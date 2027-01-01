const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Config = imports.config.index;

var VoiceService = function(options) {
    var opts = options || {};
    this.recording = false;
    this.transcribing = false;
    this._requestSeq = 0;
    this.recordProcess = null;
    this.workerProcess = null;
    this.workerStdin = null;
    this.workerStdout = null;
    this.wavPath = opts.wavPath || "/tmp/avro_voice_record.wav";
    this.binaryPath = opts.binaryPath || (Config.Paths.get_libexecdir() + "/" + Config.Settings.VOICE_BINARY_NAME);
    this.modelsDir = opts.modelsDir || (Config.Paths.get_pkgdatadir() + "/" + Config.Settings.VOICE_MODELS_SUBDIR);
};

VoiceService.prototype = {
    _normalizeMode: function(mode) {
        var normalized = (typeof mode === "string") ? mode.trim().toLowerCase() : "";
        return (Config.Settings.VOICE_SUPPORTED_MODES.indexOf(normalized) !== -1) ? normalized : Config.Settings.VOICE_MODE;
    },

    _normalizeLang: function(lang) {
        var code = (typeof lang === "string") ? lang.trim().toLowerCase() : "";
        return (Config.Settings.VOICE_SUPPORTED_LANGUAGES.indexOf(code) !== -1) ? code : Config.Settings.VOICE_LANGUAGE;
    },

    _normalizeNoiseLevel: function(level) {
        if (typeof level !== "number" || isNaN(level)) return 0;
        return Math.max(0, Math.min(100, Math.round(level)));
    },

    _buildRemoteEndpoint: function(serverUrl) {
        var base = (serverUrl && serverUrl.trim().length > 0) ? serverUrl.trim() : Config.Settings.SERVER_URL;
        base = base.replace(/\/+$/, "");
        if (/\/v1\/audio\/transcriptions$/.test(base)) return base;
        return /\/v1$/.test(base) ? base + "/audio/transcriptions" : base + "/v1/audio/transcriptions";
    },

    _deleteWav: function() {
        var file = Gio.File.new_for_path(this.wavPath);
        if (file.query_exists(null)) {
            try { file.delete(null); } catch (e) {}
        }
    },

    _closeStream: function(stream) {
        if (stream) {
            try { stream.close(null); } catch (e) {}
        }
    },

    _finishResult: function(reqId, stdoutText, parser, onResult, onError) {
        if (reqId !== this._requestSeq) return;
        this.transcribing = false;
        try {
            var payload = JSON.parse(stdoutText);
            var text = parser(payload);
            if (typeof text === "string" && text.length > 0) {
                if (onResult) onResult(text);
            } else if (onError) {
                onError((payload && payload.error) || stdoutText || "Empty transcription");
            }
        } catch (err) {
            if (onError) onError(err.message);
        }
    },

    _ensureWorker: function(lang) {
        if (this.workerProcess) return true;
        if (!Gio.File.new_for_path(this.binaryPath).query_exists(null)) return false;

        try {
            var proc = new Gio.Subprocess({
                argv: [this.binaryPath, "--serve", "--models-dir", this.modelsDir, "--lang", this._normalizeLang(lang)],
                flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
            });
            proc.init(null);
            this.workerProcess = proc;
            this.workerStdin = Gio.DataOutputStream.new(proc.get_stdin_pipe());
            this.workerStdout = Gio.DataInputStream.new(proc.get_stdout_pipe());

            var that = this;
            proc.wait_async(null, function(source, res) {
                try { source.wait_finish(res); } catch (e) {}
                if (that.workerProcess === proc) {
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

    startRecording: function(mode, lang) {
        if (this.recording || this.transcribing) return false;
        this._deleteWav();
        if (this._normalizeMode(mode) === "system") {
            this._ensureWorker(lang);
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

    stopAndTranscribe: function(options, onResult, onError) {
        if (!this.recording || !this.recordProcess) {
            if (onError) onError("Not recording");
            return;
        }
        this.recording = false;
        this.transcribing = true;
        var reqId = ++this._requestSeq;

        var opts = options || {};
        var mode = this._normalizeMode(opts.mode);
        var targetLang = this._normalizeLang(opts.language);
        var nrPct = this._normalizeNoiseLevel(opts.noiseLevel);

        var proc = this.recordProcess;
        this.recordProcess = null;
        var that = this;

        try { proc.send_signal(2); } catch (e) {}

        proc.wait_check_async(null, function(source, res) {
            try { source.wait_check_finish(res); } catch (e) {}
            if (reqId !== that._requestSeq) return;
            if (mode === "remote") {
                that._sendRemote(reqId, opts.serverUrl, opts.apiKey, opts.model, targetLang, onResult, onError);
            } else {
                that._transcribeLocal(reqId, targetLang, nrPct, onResult, onError);
            }
        });
    },

    _sendRemote: function(reqId, serverUrl, apiKey, model, lang, onResult, onError) {
        var token = (apiKey && apiKey.trim().length > 0) ? apiKey.trim() : Config.Settings.API_KEY;
        var modelName = (model && model.trim().length > 0) ? model.trim() : Config.Settings.MODEL_ID;
        var argv = ["curl", "-k", "-s", "--max-time", "15", "-X", "POST", this._buildRemoteEndpoint(serverUrl)];
        if (token.length > 0) argv.push("-H", "Authorization: Bearer " + token);
        argv.push("-F", "file=@" + this.wavPath);
        if (modelName.length > 0) argv.push("-F", "model=" + modelName);
        argv.push("-F", "language=" + lang);

        var that = this;
        try {
            var curlProc = new Gio.Subprocess({
                argv: argv,
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            });
            curlProc.init(null);
            curlProc.communicate_utf8_async(null, null, function(source, res) {
                try {
                    var [, stdout] = source.communicate_utf8_finish(res);
                    that._finishResult(reqId, stdout, function(d) { return d && d.text; }, onResult, onError);
                } catch (err) {
                    if (reqId === that._requestSeq) that.transcribing = false;
                    if (reqId === that._requestSeq && onError) onError(err.message);
                }
            });
        } catch (err) {
            if (reqId === this._requestSeq) this.transcribing = false;
            if (onError) onError(err.message);
        }
    },

    _transcribeLocal: function(reqId, lang, nrPct, onResult, onError) {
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
                try {
                    var [line] = stream.read_line_finish_utf8(res);
                    if (!line) {
                        if (reqId === that._requestSeq) that.transcribing = false;
                        if (reqId === that._requestSeq && onError) onError("Empty worker response");
                        return;
                    }
                    that._finishResult(reqId, line, function(p) { return (p && p.ok) ? p.text : null; }, onResult, onError);
                } catch (err) {
                    if (reqId === that._requestSeq) that.transcribing = false;
                    if (reqId === that._requestSeq && onError) onError(err.message);
                }
            });
        } catch (err) {
            this.shutdown();
            if (onError) onError(err.message);
        }
    },

    cancel: function() {
        this._requestSeq += 1;
        if (this.recordProcess) {
            try { this.recordProcess.send_signal(9); } catch (e) {}
            this.recordProcess = null;
        }
        this.recording = false;
        this.transcribing = false;
        this._deleteWav();
    },

    shutdown: function() {
        this.cancel();
        this._closeStream(this.workerStdin);
        this._closeStream(this.workerStdout);
        this.workerStdin = null;
        this.workerStdout = null;
        if (this.workerProcess) {
            try { this.workerProcess.force_exit(); } catch (e) {}
            this.workerProcess = null;
        }
    }
};
