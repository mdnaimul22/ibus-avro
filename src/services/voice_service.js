const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Config = imports.config.index;

var VoiceService = function() {
    this.recording = false;
    this.transcribing = false;
    this.recordProcess = null;
    this.wavPath = "/tmp/avro_voice_record.wav";
};

VoiceService.prototype = {
    startRecording: function() {
        if (this.recording || this.transcribing) return false;
        var file = Gio.File.new_for_path(this.wavPath);
        if (file.query_exists(null)) {
            try { file.delete(null); } catch (e) {}
        }
        try {
            this.recordProcess = new Gio.Subprocess({
                argv: ["arecord", "-q", "-f", "S16_LE", "-r", "16000", "-c", "1", this.wavPath],
                flags: Gio.SubprocessFlags.NONE
            });
            this.recordProcess.init(null);
            this.recording = true;
            return true;
        } catch (e) {
            this.recording = false;
            this.recordProcess = null;
            return false;
        }
    },

    stopAndTranscribe: function(serverUrl, apiKey, model, onResult, onError) {
        if (!this.recording || !this.recordProcess) {
            if (onError) onError("Not recording");
            return;
        }
        this.recording = false;
        this.transcribing = true;

        var proc = this.recordProcess;
        this.recordProcess = null;
        var that = this;

        try {
            proc.send_signal(2);
        } catch (e) {}

        proc.wait_check_async(null, function(source, res) {
            try {
                source.wait_check_finish(res);
            } catch (e) {}
            that._sendTranscription(serverUrl, apiKey, model, onResult, onError);
        });
    },

    _sendTranscription: function(serverUrl, apiKey, model, onResult, onError) {
        var base = (serverUrl && serverUrl.trim().length > 0) ? serverUrl.trim() : Config.Settings.SERVER_URL;
        base = base.replace(/\/+$/, "");
        var endpoint = /\/v1\/audio\/transcriptions$/.test(base)
            ? base
            : (/\/v1$/.test(base) ? base + "/audio/transcriptions" : base + "/v1/audio/transcriptions");
        var token = (apiKey && apiKey.trim().length > 0) ? apiKey.trim() : Config.Settings.API_KEY;
        var modelName = (model && model.trim().length > 0) ? model.trim() : Config.Settings.MODEL_ID;
        var that = this;

        var argv = [
            "curl", "-k", "-s", "--max-time", "15", "-X", "POST",
            endpoint
        ];
        if (token.length > 0) {
            argv.push("-H", "Authorization: Bearer " + token);
        }
        argv.push("-F", "file=@" + this.wavPath);
        if (modelName.length > 0) {
            argv.push("-F", "model=" + modelName);
        }
        argv.push("-F", "language=bn");

        try {
            var curlProc = new Gio.Subprocess({
                argv: argv,
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            });
            curlProc.init(null);

            curlProc.communicate_utf8_async(null, null, function(source, res) {
                that.transcribing = false;
                try {
                    var [, stdout, stderr] = source.communicate_utf8_finish(res);
                    var data = JSON.parse(stdout);
                    if (data && typeof data.text === "string" && data.text.length > 0) {
                        if (onResult) onResult(data.text);
                    } else {
                        if (onError) onError(stdout || "Empty transcription");
                    }
                } catch (err) {
                    if (onError) onError(err.message);
                }
            });
        } catch (err) {
            that.transcribing = false;
            if (onError) onError(err.message);
        }
    },

    cancel: function() {
        if (this.recordProcess) {
            try { this.recordProcess.send_signal(9); } catch (e) {}
            this.recordProcess = null;
        }
        this.recording = false;
        this.transcribing = false;
        var file = Gio.File.new_for_path(this.wavPath);
        if (file.query_exists(null)) {
            try { file.delete(null); } catch (e) {}
        }
    }
};
