# On-device receipt OCR

The browser bundles and model data in this directory are hosted alongside the app. The following upstream versions were used.

| Distribution | Source | Files in this directory |
| --- | --- | --- |
| Tesseract.js 6.0.1 | [Official npm release](https://registry.npmjs.org/tesseract.js/-/tesseract.js-6.0.1.tgz) | `tesseract.min.js`, `worker.min.js` and their upstream notice files |
| Tesseract.js-core 6.0.0 | [Official npm release](https://registry.npmjs.org/tesseract.js-core/-/tesseract.js-core-6.0.0.tgz) | `tesseract-core-lstm.wasm.js`, the non-SIMD LSTM core with WebAssembly embedded |
| Tesseract tessdata_fast 4.1.0 | [Official model sources at commit 65727574](https://github.com/tesseract-ocr/tessdata_fast/tree/65727574dfcd264acbb0c3e07860e4e9e9b22185) | `lang/jpn.traineddata.gz` and `lang/eng.traineddata.gz` |

The three upstream distributions declare Apache License 2.0. The licenses and bundled third-party notices are in [licenses](./licenses/). The JavaScript bundles are copied unchanged. The model files are the upstream model bytes compressed locally with gzip. The SHA-256 values of the uncompressed files are:

- Japanese — `1f5de9236d2e85f5fdf4b3c500f2d4926f8d9449f28f5394472d9e8d83b91b4d`
- English — `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`

This software is based in part on the work of the Independent JPEG Group.
