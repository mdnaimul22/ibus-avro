#!/usr/bin/env gjs
// =============================================================================
// Unit Tests: src/services (Suggestion Engine & Adaptive Learning)
// =============================================================================

imports.searchPath.unshift('./src');
imports.searchPath.unshift('../src');
imports.searchPath.unshift('./tests');
imports.searchPath.unshift('../tests');

const Assert = imports.helpers.assert;
const describe = Assert.describe;
const it = Assert.it;
const assert = Assert.assert;
const assertEqual = Assert.assertEqual;

const Services = imports.services.index;
const Config = imports.config.index;

describe("Services Layer - Suggestion Engine & Adaptive Scoring", function() {

    it("SuggestionBuilder generates valid word suggestions", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {}; // sandbox in memory

        var res = sb.suggest("ami");
        assert(res !== undefined, "Result should be defined");
        assert(res.words instanceof Array, "Suggestions words must be an Array");
        assert(res.words.length > 0, "Suggestions should not be empty");
        assertEqual(res.words[0], "আমি", "Top suggestion for 'ami' should be 'আমি'");
    });

    it("Committing a word increments selection frequency", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        sb.stringCommitted("ami", "আমি");
        sb.stringCommitted("ami", "আমি");
        sb.stringCommitted("ami", "আমি");

        var freq = sb._candidateSelections["ami"]["আমি"].freq;
        assertEqual(freq, 3, "Frequency should increment to 3 after 3 commits");
    });

    it("Navigation preview does NOT increment frequency", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._hasZeroFreqEntries = false;
        sb._flushSave = function() {};

        sb._recordSelection("tumi", "তুমি", false);
        sb._recordSelection("tumi", "তুমি", false);

        var freq = sb._candidateSelections["tumi"]["তুমি"].freq;
        assertEqual(freq, 0, "Preview navigation should keep freq at 0");
        assertEqual(sb._hasZeroFreqEntries, true, "Preview entry should mark store for cleanup");
    });

    it("Zero-frequency preview entries are removed by pruning", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {
            "ami": {
                "আমি": { freq: 2, lastSelected: 20 },
                "অমি": { freq: 0, lastSelected: 10 }
            },
            "khali": {
                "খালি": { freq: 0, lastSelected: 5 }
            }
        };
        sb._hasZeroFreqEntries = false;
        sb._flushSave = function() {};

        sb._pruneCandidateSelections();

        assertEqual(Object.keys(sb._candidateSelections).length, 1, "Empty key must be removed");
        assert(sb._candidateSelections["ami"]["আমি"] !== undefined, "Committed candidate must be kept");
        assert(sb._candidateSelections["ami"]["অমি"] === undefined, "Phantom candidate must be removed");
        assertEqual(sb._hasZeroFreqEntries, false, "Cleanup flag must reset after pruning");
    });

    it("Prune is skipped when candidate store is clean and within limits", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {
            "ami": {
                "আমি": { freq: 1, lastSelected: 10 }
            }
        };
        sb._hasZeroFreqEntries = false;
        sb._flushSave = function() {};

        var pruneCalls = 0;
        var originalPrune = sb._pruneCandidateSelections;
        sb._pruneCandidateSelections = function() {
            pruneCalls++;
            originalPrune.call(this);
        };

        sb._pruneIfNeeded();
        assertEqual(pruneCalls, 0, "Clean store within limit must skip prune");

        sb._hasZeroFreqEntries = true;
        sb._pruneIfNeeded();
        assertEqual(pruneCalls, 1, "Flagged store must run prune");
        assertEqual(sb._hasZeroFreqEntries, false, "Prune must clear cleanup flag");
    });

    it("High frequency candidate is prioritized and sorted to top", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        // In pure phonetic 'k', 'ক' usually comes before 'কি'.
        // Commit 'কি' 5 times to simulate frequent usage.
        for (var i = 0; i < 5; i++) {
            sb.stringCommitted("k", "কি");
        }

        var candidates = ["ক", "কি", "কী", "কে", "কা"];
        var sorted = sb._sortByPhoneticRelevance("k", candidates, "k");

        assertEqual(sorted[0], "কি", "High frequency word 'কি' must sort to index 0");
        assert(sorted.indexOf("কি") < sorted.indexOf("ক"), "'কি' should rank above 'ক'");
    });

    it("Previously selected candidate is promoted to index 0 (prevSelection = 0)", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        // Simulate committed choice for 'brO' -> 'ব্রো'
        sb.stringCommitted("brO", "ব্রো");

        var res = sb.suggest("brO");
        assertEqual(res.prevSelection, 0, "Selected candidate must be promoted to index 0");
        assertEqual(res.words[0], "ব্রো", "Top candidate must be the committed candidate 'ব্রো'");
    });

    it("Pruning limits total stored keys to PRUNE_KEEP_LIMIT", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        // Populate with keys exceeding PRUNE_KEY_LIMIT
        var limit = Config.Settings.PRUNE_KEY_LIMIT;
        var keepLimit = Config.Settings.PRUNE_KEEP_LIMIT;

        for (var i = 0; i <= limit + 50; i++) {
            var k = "key_" + i;
            sb._candidateSelections[k] = { "word": { freq: 1, lastSelected: i } };
        }

        assertEqual(Object.keys(sb._candidateSelections).length, limit + 51);

        sb._pruneCandidateSelections();

        var remainingKeys = Object.keys(sb._candidateSelections).length;
        assertEqual(remainingKeys, keepLimit, "Keys count after prune must equal PRUNE_KEEP_LIMIT (" + keepLimit + ")");
    });

    it("Pruning preserves high-frequency words over recent low-frequency words", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        var limit = Config.Settings.PRUNE_KEY_LIMIT;
        var keepLimit = Config.Settings.PRUNE_KEEP_LIMIT;

        // Old but high-frequency word (e.g., typed 40 times weeks ago)
        sb._candidateSelections["important_key"] = {
            "ইম্পোর্ট": { freq: 40, lastSelected: 1000 }
        };

        // Fill with recent low-frequency words (freq = 1, recent timestamps)
        for (var i = 1; i <= limit + 100; i++) {
            var k = "typo_" + i;
            sb._candidateSelections[k] = { "word": { freq: 1, lastSelected: 200000 + i } };
        }

        sb._pruneCandidateSelections();

        assert(sb._candidateSelections["important_key"] !== undefined, "High frequency word must NOT be pruned");
        assertEqual(sb._candidateSelections["important_key"]["ইম্পোর্ট"].freq, 40, "Frequency should remain intact");
    });

    it("Dictionary match is not hijacked by synthetic suffix derivation (e.g. jani)", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        // Preload 'jan' -> 'জান' in candidate selections
        sb.stringCommitted("jan", "জান");

        // Type 'jani'
        var res = sb.suggest("jani");
        assert(res.words.length > 0, "Should have suggestions for jani");
        assertEqual(res.words[0], "জানি", "Index 0 should be 'জানি'");
        assertEqual(res.prevSelection, 0, "prevSelection must be 0 ('জানি'), not hijacked by 'জানই'");
        assertEqual(res.words[res.prevSelection], "জানি", "Selected word must be 'জানি'");
    });

    it("Empty dictionary results are cached for repeated suggestions", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        var searchCalls = 0;
        var originalSearch = sb._dbSearch.search;
        sb._dbSearch.search = function(key) {
            searchCalls++;
            return originalSearch.call(this, key);
        };

        var first = sb.suggest("xyzq");
        var second = sb.suggest("xyzq");

        assertEqual(searchCalls, 1, "Repeated unmatched input must only search once");
        assertEqual(first.words.length, second.words.length, "Repeated results must be stable");
    });

    it("Suffix expansion returns unique candidates", function() {
        var sb = new Services.SuggestionEngine();
        sb._candidateSelections = {};
        sb._flushSave = function() {};

        var word = "shohore";
        for (var c = 1; c <= word.length; c++) {
            sb.suggest(word.substring(0, c));
        }
        var split = sb._separatePadding(word);
        split.middle = split.middle.toLowerCase();
        split.begin = sb._getClassicPhonetic(split.begin);
        split.end = sb._getClassicPhonetic(split.end);

        var suffixWords = sb._addSuffix(split);
        var unique = {};
        for (var i = 0; i < suffixWords.length; i++) {
            unique[suffixWords[i]] = true;
        }
        assertEqual(suffixWords.length, Object.keys(unique).length, "Suffix candidates must not contain duplicates");
        assert(suffixWords.indexOf("শহরে") !== -1, "Suffix expansion must include 'শহরে'");
    });

});

if (!Assert.summarize()) {
    imports.system.exit(1);
}
