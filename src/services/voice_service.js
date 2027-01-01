const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Config = imports.config.index;

var VoiceService = function(options) {
    var opts = options || {};
    this.recording = false;
    this.transcribing = false;
    this.recordProcess = null;
    this.workerProcess = null;
    this.workerStdin = null;
    this.workerStdout = null;
    this.wavPath = opts.wavPath || "/tmp/avro_voice_record.wav";
    this.binaryPath = opts.binaryPath || (Config.Paths.get_libexecdir() + "/" + Config.Settings.VOICE_BINARY_NAME);
    this.modelsDir = opts.modelsDir || (Config.Paths.get_pkgdatadir() + "/" + Config.Settings.VOICE_MODELS_SUBDIR);
};

VoiceService.prototype = {
    _normalizeLang: function(lang) {
        var code = (typeof lang === "string") ? lang.trim().toLowerCase() : "";
        return (Config.Settings.VOICE_SUPPORTED_LANGUAGES.indexOf(code) !== -1) ? code : Config.Settings.VOICE_LANGUAGE;
    },

    _normalizeNoiseLevel: function(level) {
        if (typeof level !== "number" || isNaN(level)) return 0;
        var rounded = Math.round(level);
        if (rounded < 0) return 0;
        if (rounded > 100) return 100;
        return rounded;
    },

    _ensureWorker: function(lang) {
        if (this.workerProcess) return true;
        var binFile = Gio.File.new_for_path(this.binaryPath);
        if (!binFile.query_exists(null)) return false;

        try {
            this.workerProcess = new Gio.Subprocess({
                argv: [this.binaryPath, "--serve", "--models-dir", this.modelsDir, "--lang", this._normalizeLang(lang)],
                flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
            });
            this.workerProcess.init(null);
            this.workerStdin = Gio.DataOutputStream.new(this.workerProcess.get_stdin_pipe());
            this.workerStdout = Gio.DataInputStream.new(this.workerProcess.get_stdout_pipe());

            var that = this;
            var procRef = this.workerProcess;
            procRef.wait_async(null, function(source, res) {
                try { source.wait_finish(res); } catch (e) {}
                if (that.workerProcess === procRef) {
                    that.workerProcess = null;
                    that.workerStdin = null;
                    that.workerStdout = null;
                }
            });
            return true;
        } catch (e) {
            this.shutdown();
            return false;
        }
    },

    startRecording: function(lang) {
        if (this.recording || this.transcribing) return false;
        var file = Gio.File.new_for_path(this.wavPath);
        if (file.query_exists(null)) {
            try { file.delete(null); } catch (e) {}
        }
        this._ensureWorker(lang);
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

    stopAndTranscribe: function(lang, noiseLevel, onResult, onError) {
        if (!this.recording || !this.recordProcess) {
            if (onError) onError("Not recording");
            return;
        }
        this.recording = false;
        this.transcribing = true;

        var proc = this.recordProcess;
        this.recordProcess = null;
        var targetLang = this._normalizeLang(lang);
        var nrPct = this._normalizeNoiseLevel(noiseLevel);
        var that = this;

        try {
            proc.send_signal(2);
        } catch (e) {}

        proc.wait_check_async(null, function(source, res) {
            try { source.wait_check_finish(res); } catch (e) {}
            that._transcribeLocal(targetLang, nrPct, onResult, onError);
        });
    },

    _transcribeLocal: function(lang, nrPct, onResult, onError) {
        if (!this._ensureWorker(lang) || !this.workerStdin || !this.workerStdout) {
            this.transcribing = false;
            if (onError) onError("Voice worker unavailable: " + this.binaryPath);
            return;
        }

        var that = this;
        try {
            this.workerStdin.put_string(lang + "\t" + nrPct + "\t" + this.wavPath + "\n", null);
            this.workerStdin.flush(null);
            this.workerStdout.read_line_async(GLib.PRIORITY_DEFAULT, null, function(stream, res) {
                that.transcribing = false;
                try {
                    var [line] = stream.read_line_finish_utf8(res);
                    if (!line) {
                        if (onError) onError("Empty worker response");
                        return;
                    }
                    var payload = JSON.parse(line);
                    if (payload && payload.ok && typeof payload.text === "string" && payload.text.length > 0) {
                        if (onResult) onResult(payload.text);
                    } else {
                        if (onError) onError((payload && payload.error) || "Empty transcription");
                    }
                } catch (err) {
                    if (onError) onError(err.message);
                }
            });
        } catch (err) {
            this.shutdown();
            this.transcribing = false;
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
    },

    shutdown: function() {
        this.cancel();
        if (this.workerStdin) {
            try { this.workerStdin.close(null); } catch (e) {}
            this.workerStdin = null;
        }
        if (this.workerStdout) {
            try { this.workerStdout.close(null); } catch (e) {}
            this.workerStdout = null;
        }
        if (this.workerProcess) {
            try { this.workerProcess.force_exit(); } catch (e) {}
            this.workerProcess = null;
        }
    }
};
