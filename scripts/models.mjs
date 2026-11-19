// Modelele MediaPipe folosite de extensie: un singur loc pentru adrese și sume.
// Importat de vendor.mjs (descarcă și verifică) și de build.mjs (doar verifică).

export const BASE_URL = 'https://storage.googleapis.com/mediapipe-models';

export const MODELS = [
  {
    file: 'hand_landmarker.task',
    url: `${BASE_URL}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
    sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
    size: 7819105,
  },
  {
    file: 'selfie_segmenter_landscape.tflite',
    url: `${BASE_URL}/image_segmenter/selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite`,
    sha256: '490e9ea734313e0de10fa0cd9e3c6133e36ea4db2b7a49bde9ef019f72796b8e',
    size: 250177,
  },
  {
    file: 'selfie_segmenter.tflite',
    url: `${BASE_URL}/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite`,
    sha256: '191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b',
    size: 249537,
  },
  {
    file: 'blaze_face_short_range.tflite',
    url: `${BASE_URL}/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite`,
    sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f',
    size: 229746,
  },
];

// Fișierele bibliotecii, relativ la extension/vendor/tasks-vision/
export const VENDOR_FILES = [
  'vision_bundle.mjs',
  'wasm/vision_wasm_internal.js',
  'wasm/vision_wasm_internal.wasm',
];
