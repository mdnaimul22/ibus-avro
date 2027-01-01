var Settings = {
    PRUNE_KEY_LIMIT: 10000,
    PRUNE_KEEP_LIMIT: 8000,
    SAVE_DEBOUNCE_MS: 2000,
    CANDIDATE_FILE_NAME: "/.candidate-selections.json",
    JSON_INDENT: 2,
    SCHEMA_ID: "com.omicronlab.avro",
    VOICE_ENABLED: false,
    VOICE_LANGUAGE: "bn",
    VOICE_SUPPORTED_LANGUAGES: ["bn", "en"],
    VOICE_NOISE_REDUCTION: true,
    VOICE_NOISE_LEVEL: 75,
    VOICE_BINARY_NAME: "ibus-avro-voice",
    VOICE_MODELS_SUBDIR: "models",
    VOICE_VAD_FILE: "silero_vad.onnx",
    VOICE_MODEL_FILES: {
        bn: "bn.tzf",
        en: "en-ru-uk.tzf"
    }
};
