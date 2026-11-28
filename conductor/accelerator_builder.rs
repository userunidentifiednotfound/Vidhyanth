use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardAccelerator {
    pub pins: Vec<u32>,
    pub clock_hz: u64,
    pub snapshot: Arc<[u8]>,
}

impl BoardAccelerator {
    pub fn new() -> Self {
        Self {
            pins: Vec::new(),
            clock_hz: 0,
            snapshot: Arc::new([]),
        }
    }
}
