#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EncodePreset {
    WebGpuHapQ,
}

impl EncodePreset {
    pub fn ffmpeg_format(self) -> &'static str {
        match self {
            Self::WebGpuHapQ => "hap_q",
        }
    }
}

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub chunks: u32,
    pub snappy: bool,
    pub preset: EncodePreset,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            chunks: 4,
            snappy: true,
            preset: EncodePreset::WebGpuHapQ,
        }
    }
}
