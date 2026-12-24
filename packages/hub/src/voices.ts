// The voices Fredo can speak with: Supertonic 3 (Supertone Inc., OpenRAIL-M; its license comes
// down with them), at half its size (packages/desktop/voice/half.py). Only the files we know.
// A release has no folders: `onnx/tts.json` is there as `onnx-tts.json`.
export const VOICES_URL = 'https://github.com/fredarcito/fredo/releases/download/voices-1/';
export const VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const;
/** Path, bytes, SHA-256. */
export const FILES: readonly (readonly [string, number, string])[] = [
  ['LICENSE', 15007, '0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f'],
  ['NOTICE.txt', 320, '1500d76f67530532fedf0e009337937ba357f3c09351c1970f6d3fe1e8a349f4'],
  ['onnx/duration_predictor.onnx', 1993628, '1a16579ed11eb0e604bcc13c9798a420d9bb1a0b168d4fbc26d7502c6fb2bed1'],
  ['onnx/text_encoder.onnx', 18474582, '349bd8d224512400a0fd935336ca29382d47327b3ab501663f6405d905bd9f6f'],
  ['onnx/tts.json', 8253, '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09'],
  ['onnx/unicode_indexer.json', 277676, '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f'],
  ['onnx/vector_estimator.onnx', 128734812, '7b20c1df2d9950d637f2cd632c4d4b1f1ca6101438e24d951936955119db1e6a'],
  ['onnx/vocoder.onnx', 50810772, '1237a580c3303326c31c99bd45a1babef9eb61855ef63c349d082b08d4a28bf0'],
  ['voice_styles/F1.json', 292046, 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2'],
  ['voice_styles/F2.json', 292423, '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6'],
  ['voice_styles/F3.json', 290794, '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab'],
  ['voice_styles/F4.json', 291808, 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b'],
  ['voice_styles/F5.json', 291479, '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d'],
  ['voice_styles/M1.json', 291748, 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b'],
  ['voice_styles/M2.json', 292055, 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50'],
  ['voice_styles/M3.json', 290198, 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b'],
  ['voice_styles/M4.json', 291522, 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303'],
  ['voice_styles/M5.json', 291469, 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2'],
];
