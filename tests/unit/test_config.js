#!/usr/bin/env gjs
// =============================================================================
// Unit Tests: src/config Layer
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

const Config = imports.config.index;

describe("Config Layer - Settings & Paths", function() {

    it("Settings constants are properly defined as single source of truth", function() {
        var S = Config.Settings;
        assert(S !== undefined, "Settings object should be exported");
        assertEqual(S.PRUNE_KEY_LIMIT, 10000, "PRUNE_KEY_LIMIT should be 10000");
        assertEqual(S.PRUNE_KEEP_LIMIT, 8000, "PRUNE_KEEP_LIMIT should be 8000");
        assertEqual(S.SAVE_DEBOUNCE_MS, 2000, "SAVE_DEBOUNCE_MS should be 2000 ms");
        assertEqual(S.CANDIDATE_FILE_NAME, "/.candidate-selections.json", "CANDIDATE_FILE_NAME matches standard");
        assertEqual(S.JSON_INDENT, 2, "JSON_INDENT should be 2 spaces");
        assertEqual(S.SCHEMA_ID, "com.omicronlab.avro", "SCHEMA_ID matches GSettings schema");
        assertEqual(S.VOICE_ENABLED, false, "VOICE_ENABLED default is false");
        assertEqual(S.VOICE_LANGUAGE, "bn", "VOICE_LANGUAGE default is bn");
        assertEqual(S.VOICE_SUPPORTED_LANGUAGES.join(","), "bn,en", "VOICE_SUPPORTED_LANGUAGES supports bn and en");
        assertEqual(S.VOICE_NOISE_REDUCTION, true, "VOICE_NOISE_REDUCTION default is true");
        assertEqual(S.VOICE_NOISE_LEVEL, 75, "VOICE_NOISE_LEVEL default is 75");
        assertEqual(S.VOICE_BINARY_NAME, "ibus-avro-voice", "VOICE_BINARY_NAME matches helper executable");
        assertEqual(S.VOICE_VAD_FILE, "silero_vad.onnx", "VOICE_VAD_FILE matches Silero VAD model");
        assertEqual(S.VOICE_MODEL_FILES.bn, "bn.tzf", "Bengali model matches bn.tzf");
        assertEqual(S.VOICE_MODEL_FILES.en, "en-ru-uk.tzf", "English model matches en-ru-uk.tzf");
    });

    it("Paths provides valid pkgdatadir and libexecdir", function() {
        var P = Config.Paths;
        assert(P !== undefined, "Paths object should be exported");
        assert(typeof P.get_pkgdatadir === "function", "get_pkgdatadir is a function");
        assert(typeof P.get_libexecdir === "function", "get_libexecdir is a function");
        assert(P.get_pkgdatadir().length > 0, "pkgdatadir is non-empty");
        assert(P.get_libexecdir().length > 0, "libexecdir is non-empty");
    });

});

if (!Assert.summarize()) {
    imports.system.exit(1);
}
