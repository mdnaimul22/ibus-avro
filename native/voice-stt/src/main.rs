use std::env;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};

fn read_wav_mono_16k(path: &Path) -> Result<Vec<f32>, String> {
    let mut file = File::open(path).map_err(|e| format!("open wav: {e}"))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|e| format!("read wav: {e}"))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("invalid WAV header".to_string());
    }

    let mut pos = 12usize;
    let mut sample_rate = 0u32;
    let mut channels = 0u16;
    let mut bits_per_sample = 0u16;
    let mut pcm_range: Option<(usize, usize)> = None;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(size).min(bytes.len());

        if id == b"fmt " && size >= 16 && data_start + 16 <= bytes.len() {
            channels = u16::from_le_bytes(bytes[data_start + 2..data_start + 4].try_into().unwrap());
            sample_rate = u32::from_le_bytes(bytes[data_start + 4..data_start + 8].try_into().unwrap());
            bits_per_sample = u16::from_le_bytes(bytes[data_start + 14..data_start + 16].try_into().unwrap());
        } else if id == b"data" {
            pcm_range = Some((data_start, data_end));
            break;
        }
        pos = data_start + size + (size & 1);
    }

    let (start, end) = pcm_range.ok_or_else(|| "missing WAV data chunk".to_string())?;
    if sample_rate != 16_000 || channels != 1 || bits_per_sample != 16 {
        return Err(format!("unsupported WAV format: {sample_rate}Hz ch={channels} bits={bits_per_sample}"));
    }

    let raw = &bytes[start..end];
    let mut samples = Vec::with_capacity(raw.len() / 2);
    for chunk in raw.chunks_exact(2) {
        let s = i16::from_le_bytes([chunk[0], chunk[1]]);
        samples.push(f32::from(s) / 32768.0);
    }
    Ok(samples)
}

fn json_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push('"');
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn model_filename(lang: &str) -> Result<&'static str, String> {
    match lang.trim().to_ascii_lowercase().as_str() {
        "bn" => Ok("bn.tzf"),
        "en" => Ok("en-ru-uk.tzf"),
        other => Err(format!("unsupported language: {other}")),
    }
}

struct WorkerState {
    models_dir: PathBuf,
    loaded_lang: String,
    models: Option<tinyasr::Models>,
}

impl WorkerState {
    fn new(models_dir: PathBuf) -> Self {
        Self { models_dir, loaded_lang: String::new(), models: None }
    }

    fn ensure_loaded(&mut self, lang: &str) -> Result<&tinyasr::Models, String> {
        let normalized = lang.trim().to_ascii_lowercase();
        if self.models.is_some() && self.loaded_lang == normalized {
            return Ok(self.models.as_ref().unwrap());
        }

        let asr_file = model_filename(&normalized)?;
        let asr_path = self.models_dir.join(asr_file);
        let vad_path = self.models_dir.join("silero_vad.onnx");
        if !asr_path.exists() {
            return Err(format!("missing model file: {}", asr_path.display()));
        }
        if !vad_path.exists() {
            return Err(format!("missing VAD file: {}", vad_path.display()));
        }

        self.models = None;
        let mut loaded = tinyasr::Models::load_file(&asr_path, &vad_path).map_err(|e| e.to_string())?;
        let threads = std::thread::available_parallelism().map(|n| n.get().min(4)).unwrap_or(2);
        loaded.set_threads(threads);
        self.loaded_lang = normalized;
        self.models = Some(loaded);
        Ok(self.models.as_ref().unwrap())
    }

    fn transcribe_wav(&mut self, lang: &str, wav_path: &Path) -> Result<String, String> {
        let pcm = read_wav_mono_16k(wav_path)?;
        if pcm.is_empty() {
            return Ok(String::new());
        }
        let normalized = lang.trim().to_ascii_lowercase();
        let models = self.ensure_loaded(&normalized)?;
        let mut job = tinyasr::Transcription::new(models, &normalized, tinyasr::DEFAULT_BEAM)?;
        job.push(&pcm);
        job.finish();

        let mut text = String::new();
        for piece in job {
            for word in piece {
                if !word.join && !text.is_empty() && !text.ends_with('\n') {
                    text.push(' ');
                }
                text.push_str(&word.text);
            }
        }
        Ok(text.trim().to_string())
    }
}

fn format_response(res: Result<String, String>) -> String {
    match res {
        Ok(text) => format!("{{\"ok\":true,\"text\":{}}}", json_escape(&text)),
        Err(err) => format!("{{\"ok\":false,\"error\":{}}}", json_escape(&err)),
    }
}

fn parse_args() -> Result<(bool, PathBuf, String, Option<PathBuf>), String> {
    let args: Vec<String> = env::args().collect();
    let mut serve = false;
    let mut models_dir = PathBuf::from("/usr/share/ibus-avro/models");
    let mut lang = String::from("bn");
    let mut wav: Option<PathBuf> = None;

    let mut i = 1usize;
    while i < args.len() {
        match args[i].as_str() {
            "--serve" => serve = true,
            "--models-dir" if i + 1 < args.len() => {
                i += 1;
                models_dir = PathBuf::from(&args[i]);
            }
            "--lang" if i + 1 < args.len() => {
                i += 1;
                lang = args[i].clone();
            }
            "--wav" if i + 1 < args.len() => {
                i += 1;
                wav = Some(PathBuf::from(&args[i]));
            }
            flag => return Err(format!("unknown or incomplete argument: {flag}")),
        }
        i += 1;
    }
    Ok((serve, models_dir, lang, wav))
}

fn main() {
    let (serve, models_dir, lang, wav) = match parse_args() {
        Ok(parsed) => parsed,
        Err(e) => {
            println!("{}", format_response(Err(e)));
            std::process::exit(1);
        }
    };

    let mut state = WorkerState::new(models_dir);
    if !serve {
        let Some(wav_path) = wav else {
            println!("{}", format_response(Err("missing --wav path".to_string())));
            std::process::exit(1);
        };
        let out = format_response(state.transcribe_wav(&lang, &wav_path));
        println!("{out}");
        return;
    }

    let _ = state.ensure_loaded(&lang);

    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line_res in BufReader::new(stdin.lock()).lines() {
        let Ok(line) = line_res else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = if let Some((req_lang, req_arg)) = trimmed.split_once('\t') {
            if req_arg == "__WARMUP__" {
                format_response(state.ensure_loaded(req_lang).map(|_| String::new()))
            } else {
                format_response(state.transcribe_wav(req_lang, Path::new(req_arg)))
            }
        } else {
            format_response(Err("expected <lang>\\t<wav_path>".to_string()))
        };
        if writeln!(stdout, "{response}").is_err() || stdout.flush().is_err() {
            break;
        }
    }
}
