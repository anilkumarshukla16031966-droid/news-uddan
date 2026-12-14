'use strict';

// TEMPLATE ONLY — not a voice-cloning provider and intentionally cannot synthesize.
// The user must choose a provider, review its consent/data terms, and supply their
// own clean voice sample privately. Implement this adapter only after that choice.
//
// Required interface:
//   async function synthesize({ text, language, voiceId, samplePath, outputPath, apiKey })
// The adapter must write a valid MP3/WAV/OGG/FLAC/AAC audio file to outputPath.
// Read apiKey from the call argument or Render Environment; never log or commit it.

async function synthesize() {
  throw new Error('Voice provider is not configured. Choose a supported provider and implement its adapter.');
}

module.exports = { ready: false, synthesize };
