#!/usr/bin/env gjs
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

describe("Services Layer - VoiceService", function() {

    it("VoiceService initializes in clean idle state", function() {
        var vs = new Services.VoiceService();
        assert(vs !== undefined, "VoiceService instance should be defined");
        assertEqual(vs.recording, false, "recording flag should be false initially");
        assertEqual(vs.transcribing, false, "transcribing flag should be false initially");
        assertEqual(vs.recordProcess, null, "recordProcess should be null initially");
        assertEqual(vs.workerProcess, null, "workerProcess should be null initially");
    });

    it("VoiceService resolves system and remote modes cleanly with system default", function() {
        var vs = new Services.VoiceService();
        assertEqual(vs._normalizeMode("system"), "system", "Should keep system");
        assertEqual(vs._normalizeMode("REMOTE"), "remote", "Should normalize REMOTE to remote");
        assertEqual(vs._normalizeMode("unknown"), Config.Settings.VOICE_MODE, "Unknown mode falls back to system");
    });

    it("VoiceService normalizes OpenAI-compatible remote endpoints", function() {
        var vs = new Services.VoiceService();
        assertEqual(vs._buildRemoteEndpoint("http://10.147.18.86:8005"), "http://10.147.18.86:8005/v1/audio/transcriptions");
        assertEqual(vs._buildRemoteEndpoint("http://10.147.18.86:8005/v1"), "http://10.147.18.86:8005/v1/audio/transcriptions");
        assertEqual(vs._buildRemoteEndpoint("https://host:8030/v1/audio/transcriptions"), "https://host:8030/v1/audio/transcriptions");
    });

    it("VoiceService resolves supported languages and falls back safely to default bn", function() {
        var vs = new Services.VoiceService();
        assertEqual(vs._normalizeLang("en"), "en", "Should keep en");
        assertEqual(vs._normalizeLang("BN"), "bn", "Should normalize BN to bn");
        assertEqual(vs._normalizeLang("fr"), Config.Settings.VOICE_LANGUAGE, "Unsupported lang resolves to default bn");
    });

    it("VoiceService clamps noise reduction percentage to 0..100", function() {
        var vs = new Services.VoiceService();
        assertEqual(vs._normalizeNoiseLevel(75), 75, "Should preserve 75");
        assertEqual(vs._normalizeNoiseLevel(-10), 0, "Negative noise level clamps to 0");
        assertEqual(vs._normalizeNoiseLevel(150), 100, "Overflow noise level clamps to 100");
        assertEqual(vs._normalizeNoiseLevel(NaN), 0, "NaN noise level resets to 0");
    });

    it("stopAndTranscribe triggers error callback when not recording", function() {
        var vs = new Services.VoiceService();
        var errorCalled = false;
        vs.stopAndTranscribe({ mode: "system", language: "bn", noiseLevel: 75 }, function() {}, function(err) {
            errorCalled = true;
            assertEqual(err, "Not recording", "Should report not recording");
        });
        assert(errorCalled, "onError callback should be called");
    });

    it("cancel resets state and nullifies process handle", function() {
        var vs = new Services.VoiceService();
        vs.recording = true;
        vs.transcribing = true;
        vs.cancel();
        assertEqual(vs.recording, false, "recording should be reset to false");
        assertEqual(vs.transcribing, false, "transcribing should be reset to false");
        assertEqual(vs.recordProcess, null, "process should be null");
    });

});

if (!Assert.summarize()) {
    imports.system.exit(1);
}
