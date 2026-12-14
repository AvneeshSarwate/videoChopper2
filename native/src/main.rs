mod config;
mod encode;
mod happack;
mod platform;

use anyhow::{Context, Result};
use config::AppConfig;
use encode::ffmpeg::{encode_hap_q_mov, probe_input};
use happack::{mov_reader::HapMovie, writer::write_happack};
use std::{
    path::PathBuf,
    sync::{atomic::AtomicBool, Arc},
};

fn main() -> Result<()> {
    let mut arguments = std::env::args_os().skip(1);
    let input = PathBuf::from(arguments.next().context("Expected input video")?);
    let output = PathBuf::from(arguments.next().context("Expected output path")?);
    let temporary = tempfile::tempdir_in(output.parent().context("Invalid output path")?)?;
    let mov = temporary.path().join("encoded.mov");
    let pack = temporary.path().join("encoded.happack");
    let config = AppConfig::default();
    let probe = probe_input(&input)?;
    encode_hap_q_mov(
        &input,
        &mov,
        probe.duration_seconds,
        &config,
        Arc::new(AtomicBool::new(false)),
        |_, _| {},
        |line| eprintln!("{line}"),
    )?;
    let movie = HapMovie::read(&mov)?;
    write_happack(&movie, &mov, &pack, &probe, &config)?;
    std::fs::rename(pack, output)?;
    Ok(())
}
