# Computer Vision Research: Datasets, Models, Licenses, and Browser Runtimes

Date: 2026-12-24 | Task: **G-002** | Scope: Choosing the model, runtime, and data strategy for **G-004** (in-browser hold segmentation), **G-006** (hold-type classification), and offline labeling in `tools/cv/`.

> **Commercial-use rule:** Crux is intended to be a commercial product. Every model architecture, pretrained weight file, runtime, and dataset below is assessed separately for code, weights, and data licensing. Items marked **AVOID** must not be shipped in Crux without an explicit paid commercial license or legal sign-off.
>
> **Verification note:** All claims reflect public documentation and search results checked on 2026-12-24. Always re-verify the exact license snapshot of any dataset card or weight checkpoint at download time before adding it to training pipelines.

---

## Executive summary

| Decision | Choice | Why |
|---|---|---|
| **Primary model (G-004)** | **`RTMDet-Ins-tiny`** (640×640; upgrade path: `RTMDet-Ins-s`) | Permissive **Apache 2.0** code and weights; compact CNN (**~5.6M params, ~20–23 MB FP32 ONNX / ~10–11 MB FP16 / ~6–8 MB INT8**); clean ONNX export; realistic for iPhone Safari memory and download budgets. |
| **Fallback / high-accuracy model** | **`RF-DETR-Seg-Nano`** (or `Small`) | Every `RF-DETR-Seg` size is **Apache 2.0** with far stronger COCO mask accuracy (40.1–42.9 Mask AP), but DINOv2 weights are heavy (**~134 MB FP32 / ~65–70 MB FP16 / ~35–45 MB INT8** ONNX) and WebGPU memory overhead is risky on mobile Safari. Use if `RTMDet-Ins-tiny` misses G-004 targets, or as a desktop/future-server option. |
| **Runtime-load fallback** | **G-003 classical detector** | Zero download, always available offline or if model initialization/OOM fails. |
| **Browser runtime (G-004)** | **`onnxruntime-web`** (MIT) in a Web Worker | Best portability and smallest dependency footprint. Use **WASM + SIMD** as the guaranteed baseline (especially on **iPhone Safari**); enable **WebGPU** only after feature-detection and real-device verification. |
| **Offline auto-labeling (`tools/cv/`)** | **`SAM 2.1 Tiny`** or **`EfficientSAM-ti`** (both Apache 2.0) | Never ship standalone in-browser (promptable, too heavy for automatic multi-hold detection), but ideal offline for fast polygon labeling on owned gym photos. |
| **Explicit legal red lines** | Avoid **YOLOv8/11/26**, **FastSAM**, **YOLOv9**, **YOLOv10**, **YOLO-NAS pretrained weights**, **EdgeSAM** | AGPL-3.0 / GPL-3.0 copyleft (including trained weights per Ultralytics terms), restrictive pretrained-weight terms, or unverified non-commercial clauses. |

---

## 1. Ranked shortlist: segmentation and detection models

Status legend: **SAFE** = permissive for closed-source commercial use; **CONDITIONAL** = commercial use possible with constraints; **AVOID** = copyleft or restricted license without paid agreement.

| Rank | Model | Type | License (code / weights) | Size (params / ONNX FP32 → FP16 → INT8) | Reported COCO accuracy | Browser / ONNX / iOS Safari | Commercial status |
|---:|---|---|---|---|---|---|---|
| **1** | **`RTMDet-Ins-tiny`** ([MMDetection](https://github.com/open-mmlab/mmdetection)) | Instance seg (CNN) | Apache 2.0 / Apache 2.0 | ~5.6M params, ~11.8 GFLOPs @ 640; ~20–23 MB → ~10–11 MB → ~6–8 MB | ~40.5 Box AP, **~35.4 Mask AP** (640×640) | MMDeploy ONNX export; needs lightweight JS mask post-processing (coeffs × protos + NMS). Runs on ORT Web WASM SIMD on iOS Safari. | **SAFE** |
| **2** | **`RTMDet-Ins-s`** ([MMDetection](https://github.com/open-mmlab/mmdetection)) | Instance seg (CNN) | Apache 2.0 / Apache 2.0 | ~10.2M params, ~21.5 GFLOPs @ 640; ~36–41 MB → ~18–20 MB → ~10–13 MB | ~44.0 Box AP, **~38.7 Mask AP** (640×640) | Same as `tiny`; ~2× compute, still viable in INT8/FP16 on modern phones. Test latency on target iPhone before choosing over `tiny`. | **SAFE** |
| **3** | **`RF-DETR-Seg-Nano`** ([Roboflow RF-DETR](https://github.com/roboflow/rf-detr)) | Instance seg (DINOv2 ViT) | Apache 2.0 / Apache 2.0 | ~33.6M params @ 312×312; ~134 MB → ~65–70 MB → ~35–45 MB | **63.0 Mask AP50 / 40.1 AP50:95** | Native `model.export(format="onnx")`. Strong on WebGPU (desktop/Android Chrome/Edge); **heavy RAM/VRAM overhead** and slow on WASM CPU (iOS Safari). Larger variants split `.onnx` + `.onnx_data`. | **SAFE** (weight/RAM tradeoff) |
| **4** | **`RF-DETR-Seg-Small`** ([Roboflow RF-DETR](https://github.com/roboflow/rf-detr)) | Instance seg (DINOv2 ViT) | Apache 2.0 / Apache 2.0 | ~33.7M params @ 384×384; ~135+ MB FP32 | **66.2 Mask AP50 / 42.9 AP50:95** | Same caveats as Nano; better for small holds due to 384×384 input, heavier in browser. | **SAFE** (weight/RAM tradeoff) |
| **5** | **`EfficientSAM-ti`** / **`MobileSAM`** | Promptable seg (ViT/TinyViT) | Apache 2.0 / Apache 2.0 | ~40–60 MB total (encoder + decoder) | Prompt-based (not standalone mAP detector) | ONNX exports work in ORT Web, but requires prompts or slow auto-mask grids. **Best used offline in `tools/cv/` for labeling**, not G-004 auto-detection. | **SAFE** (offline tool) |
| **6** | **`SAM 2.1 Tiny`** (Meta) | Promptable seg (image/video) | Apache 2.0 / Apache 2.0 | ~78 MB (Tiny) to ~162 MB (Base) | Prompt-based | Too large/slow for client-only phone auto-detection; excellent for offline mask refinement in `tools/cv/`. | **SAFE** (offline tool) |
| **7** | **`YOLACT`** | Instance seg (ResNet-50/101) | MIT / MIT | ~150–300 MB+ FP32 → ~40–80 MB INT8 | Legacy (~29–31 Mask AP) | Large payload and custom matrix NMS post-processing; outdated accuracy vs `RTMDet-Ins`. | **SAFE** (not recommended) |
| **8** | **`YOLOX`** / **`PP-YOLOE`** | Detection only (box) | Apache 2.0 / Apache 2.0 | Small variants ~10–30 MB | Strong box AP; **no native official seg weights** | Would require custom mask head or second-stage segmenter. | **SAFE** (box-only) |
| **9** | **`Mask R-CNN` / `SOLOv2`** ([MMDetection](https://github.com/open-mmlab/mmdetection)) | Instance seg (2-stage / dynamic kernel) | Apache 2.0 (MMDet; upstream AdelaiDet `SOLOv2` is non-commercial!) | ~170–400 MB+ FP32 → ~50–100 MB INT8 | Good Mask AP | RPN/RoIAlign and dynamic kernels map poorly to ORT Web; high browser latency and memory pressure. | **CONDITIONAL** (poor browser fit) |
| **—** | **`YOLOv8-seg` / `YOLO11-seg` / `YOLO26-seg`** | Instance seg (CNN) | **AGPL-3.0** (or paid Ultralytics Enterprise) | Small (~6–12 MB INT8) | High (widely used in climbing demos) | Good browser support, **but license extends to custom-trained weights** when trained via Ultralytics unless Enterprise license is purchased. | **AVOID** (needs paid license) |
| **—** | **`FastSAM`** | All-instance seg (YOLOv8-seg) | **AGPL-3.0** | ~45–47 MB (`FastSAM-s`) to ~275 MB (`FastSAM-x`) | — | Inherits Ultralytics AGPL-3.0 restrictions. | **AVOID** |
| **—** | **`YOLOv9` / `YOLOv10`** | Detection (no official seg) | **GPL-3.0** (`v9`) / **AGPL-3.0** (`v10`) | Small | High box AP | Copyleft; also detection-focused rather than native seg. | **AVOID** |
| **—** | **`YOLO-NAS`** (SuperGradients / Deci) | Detection / multi-task | Apache 2.0 code / **restricted pretrained weights** | — | — | Cannot legally ship official pretrained weights commercially without a written license. | **AVOID** (pretrained weights) |
| **—** | **`EdgeSAM`** | Promptable seg | Custom / restrictive upstream terms | ~40–50 MB | — | Verify upstream license before any commercial use. | **AVOID / VERIFY** |

### Why not RF-DETR-Seg as the primary G-004 model?
1. **License is clean:** Roboflow explicitly licenses **all `RF-DETR-Seg` sizes (Nano through 2XLarge) under Apache 2.0** (unlike `RF-DETR` detection tiers Atto/Femto/Pico/XL/2XL, which use Roboflow PML 1.0 in `rfdetr[plus]`).
2. **Download and memory cost is the blocker for phone web apps:** Because it uses a DINOv2 ViT backbone, even `RFDETRSegNano` is ~134 MB FP32 (~35–45 MB INT8) vs ~6–8 MB INT8 for `RTMDet-Ins-tiny`. WebGPU intermediate activations can easily push browser VRAM/RAM overhead to several hundred MB to >1 GB, risking tab reloads on iOS Safari.
3. **Where it shines:** If Crux later adds an optional desktop/high-end mode, runs server-side inference, or finds `RTMDet-Ins-tiny` cannot reach G-004's recall/precision targets (≥ 0.90 / ≥ 0.85), `RF-DETR-Seg-Nano` or `Small` is the first Apache 2.0 upgrade to test.

### Resolution warning for climbing holds
Standard `640×640` inputs (or `312×312` in `RF-DETR-Seg-Nano`) shrink tiny footholds and distant crimps on tall walls to only a few pixels. During G-004, benchmark:
- `RTMDet-Ins-tiny` @ `640×640` (baseline fast path)
- `RTMDet-Ins-tiny` @ `960×960` or `1280×1280` (or simple 2×2 overlapping tiles) on the G-001 held-out gyms to quantify the small-hold recall vs latency tradeoff.

---

## 2. Browser runtimes and iPhone Safari reality

| Runtime | License | JS / runtime footprint (approx.) | WebGPU on desktop Chrome/Edge | WebGPU on **iPhone Safari** | WASM SIMD / fallback | Notes |
|---|---|---|---|---|---|---|
| **`onnxruntime-web`** ([microsoft/onnxruntime](https://github.com/microsoft/onnxruntime)) | **MIT** | Small JS wrapper + **~20 MB** default WASM uncompressed (~3–8 MB with custom stripped op build; lazy-loaded) | Supported | **Not officially supported (`❌`)** in ORT Web support matrix ([onnxruntime.ai](https://onnxruntime.ai)); WebKit bugs/memory limits reported | **Fully supported** (`ort-wasm-simd.wasm`); single-threaded by default, multi-threaded with COOP/COEP | **Recommended.** Mature ONNX ecosystem; explicit `.dispose()` needed to prevent leaks. |
| **`@huggingface/transformers`** (Transformers.js) | **Apache 2.0** | ~50–300 KB JS + ORT Web WASM/WebGPU binaries (~1.5–3 MB+ compressed) | Supported | Inherits ORT Web limitations; actively improving Safari WebGPU shaders | Supported | Convenient wrapper for HF-hosted transformer models, but extra abstraction over raw ORT Web with little benefit for `RTMDet-Ins`. |
| **`@litertjs/core`** (LiteRT.js / Google AI Edge) | **Apache 2.0** | ~100–400 KB JS + ~1–2 MB WASM/WebGPU chunks | Supported | Targeting modern Safari/iOS WebGPU + WASM | Supported | Good if standardizing on `.tflite` models; adds extra conversion step from PyTorch/MMDetection. |
| **`@tensorflow/tfjs`** | **Apache 2.0** | ~300 KB–1.2+ MB (tree-shakeable) | Supported | WebGPU backend available on Safari 18+/26+ | WebGL/WASM supported | Legacy ecosystem for modern instance segmentation; heavier conversion path from PyTorch. |

### Key iOS Safari constraints to design for in G-004 (and C-009)
1. **Treat WASM SIMD as the iPhone baseline:** Even though iOS/iPadOS 26+ ships platform WebGPU, `onnxruntime-web`'s official support matrix still marks Safari (iOS) and Chrome/Edge (iOS) as unsupported for the WebGPU EP (all iOS browsers use WebKit). Feature-detect WebGPU, benchmark on a real iPhone before enabling it on iOS, and always keep WASM SIMD as the default safe path.
2. **COOP/COEP headers for multi-threaded WASM:** `onnxruntime-web` multi-threaded WASM (`SharedArrayBuffer`, up to ~3–4× faster on multi-core CPUs) requires the static host (task **C-009**) to serve:
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
   Without these headers (`window.crossOriginIsolated === false`), ORT Web cleanly falls back to single-threaded SIMD WASM.
3. **Cache model weights once:** Store the downloaded `.onnx` blob in **IndexedDB** (or Cache API) so users download ~6–11 MB once rather than per visit. Lazy-load the runtime and WASM binaries outside the main Vite chunk.
4. **Memory discipline:** iOS Safari enforces strict tab memory caps (Jetsam) and lower GPU storage buffer limits than desktop. Always call `.dispose()` on input/output tensors and sessions, avoid holding full-resolution intermediate copies in JS, and fall back to **G-003** on any load or inference error.

---

## 3. Climbing hold and route datasets

> **Privacy & provenance rule (from `AGENTS.md`):** Never commit photos of identifiable people or images without clear permission/license. User-uploaded community datasets on Roboflow Universe or aggregators can contain unverified source images—audit before commercial training.

| Dataset | Task / contents | Scale | License | Commercial status | Caveats & notes |
|---|---|---|---|---|---|
| **Owned Crux gym photos (G-001 + future)** | Eval + training: outlines, type, facing, route ID, start/finish, wall angle, scale | Start: 20–30 photos (3+ gyms) for G-001 | Owned / consented | **SAFE (gold standard)** | Only dataset guaranteed clean for commercial use and matched to Crux's exact camera geometry and hold-type rubric. Never train on held-out test gyms. |
| **Climbing Holds and Volumes** (`Blackcreed`, [Roboflow Universe](https://universe.roboflow.com/)) | Hold + volume detection / instance segmentation | ~1,717 images | **CC BY 4.0** (listed on dataset card) | **CONDITIONAL** | Attribution required. Verify individual image provenance (no identifiable people, no scraped proprietary gym watermarks) before commercial training. |
| **ClimbTag / Climbing Hold Detection variants** ([Roboflow Universe](https://universe.roboflow.com/)) | Hold + volume polygons & bboxes | Varies by project (hundreds to ~2k images) | **CC BY 4.0** (on selected projects) | **CONDITIONAL** | Check the specific workspace license card at download time; community forks vary widely in label consistency and license accuracy. |
| **Indoor Climbing Gym Hold and Route Segmentation** (Tomáš Sláma / [`xiaoxiae`](https://github.com/xiaoxiae/Indoor-Climbing-Hold-and-Route-Segmentation), Kaggle mirror) | Holds + route grouping across 2 gyms (`bh`, `bh-phone`, `sm`) | 19 manually annotated VIA images (8 fully route-annotated) | **CC BY-SA 4.0** (data); **GPL-3.0** (repo code!) | **CONDITIONAL (data) / AVOID (code)** | ShareAlike requires derived datasets to keep CC BY-SA 4.0 terms. **Never copy code from the GPL-3.0 repo.** Useful as a small reference for route-grouping experiments (G-005). |
| **`ClimbVision/ClimbInst`** ([Hugging Face](https://huggingface.co/datasets/ClimbVision/ClimbInst)) | Instance segmentation (holds + volumes; SAM-assisted + Labelme refined) | **1,509 images** (1,169 train / 290 val / 50 test), **89,020 instances** | **Delegates to constituent image sources** (no single license) | **BLOCKED pending audit** | Aggregates multiple sources, including Tomáš Sláma's CC BY-SA 4.0 images and individually gathered photos. Do **not** use commercially unless every source image is audited and cleared. |
| **Hold-type classification projects** (e.g., `climbai`, `Brage`, `Kaggle Dataset` on [Roboflow Universe](https://universe.roboflow.com/)) | Bbox / classification: `jug`, `crimp`, `sloper`, `pinch`, `pocket`, `volume` | Small to medium community forks | **CC BY 4.0** (selected projects) | **CONDITIONAL** | Hold-type definitions are subjective and inconsistent across uploaders; 2D photos lack depth. Use only as weak pretraining/exploration, **not** as held-out evaluation truth. |
| **The Way Up** ([arXiv:2505.12854](https://arxiv.org/abs/2505.12854)) | Video hold-usage / contact detection in sport climbing | Video dataset | Check paper/repo terms | **Not directly applicable** | Solves temporal climber-hold contact (reported 90.2% event F1), not static wall segmentation. Reference only. |
| **Reference codebases:** [`andples/climbing-hold-segmentation`](https://github.com/andples/climbing-hold-segmentation), [`lyrx/climbnet`](https://github.com/lyrx/climbnet) | YOLO+SAM2 / Mask R-CNN pipelines | Code / pipelines | Verify per repo (note YOLO dependencies are AGPL-3.0) | **Reference only** | Useful architectural pattern: detector + promptable SAM offline for pseudo-labeling. Do not vendor AGPL dependencies or Ultralytics weights. |

### Note on commercial climbing boards (MoonBoard, Kilter, Tension)
Proprietary board catalogs, app hold renders, and branded problem datasets are **not** assumed commercially reusable. Do not scrape or train on them without explicit written permission.

---

## 4. How many labeled photos are needed?

Estimates assume **COCO-pretrained transfer learning** (`RTMDet-Ins-tiny`), strong augmentations (flip, crop, scale, brightness/white-balance jitter), and **splits grouped by gym** (never random image splits).

| Phase | Goal | Minimum images / instances | Expected realism / benchmarks |
|---|---|---|---|
| **Phase 0 (G-001)** | Measure baseline & tune G-003 classical detector | **20–30 photos** across 3+ gyms (mixed lighting, wall angle + 1 known scale) | Zero training. Establishes held-out gym F1, mask IoU, type accuracy, and route-membership F1. |
| **Phase 1a (PoC)** | Fine-tune `RTMDet-Ins-tiny` (`hold`, `volume`) | **~150–300 images** (~8k–15k holds) | Works on similar walls; fragile under unseen lighting, spray walls, or textured volumes. |
| **Phase 1b (G-004 target)** | Hit **recall ≥ 0.90, precision ≥ 0.85** on held-out gyms | **~1,000–2,000 commercially cleared images** (~50k–100k hold instances, similar to `Blackcreed`/`ClimbInst` scale), **including 200–400 Crux-domain phone photos** + empty-wall / floor / rope / chalk-bag hard negatives | Public climbing-hold datasets typically reach **~85–95% box mAP@0.5** (75–83% @ 0.5:0.95) and **~70–82% mask mAP@0.5** (50–60% @ 0.5:0.95) at higher resolutions. |
| **Phase 2 (G-006 classifier)** | Predict calibrated `jug` / `crimp` / `sloper` / `pinch` / `pocket` / `edge` / `volume` / `unknown` (+ facing) | **~300–500 labeled hold crops *per class*** (~2,500–4,000+ crops total) from multiple gyms & angles | Decoupled crop classifier is far easier to iterate and calibrate than forcing fine-grained types into a tiny single-stage segmenter. Single-photo depth limits will still require `unknown` and user correction. |

**Data efficiency tip:** Build an offline semi-automated labeling script in `tools/cv/` using **`SAM 2.1 Tiny`** or **`EfficientSAM-ti`** (both Apache 2.0) to turn rough box/point clicks on owned gym photos into clean polygons, then manually verify every mask. This cuts labeling effort sharply without introducing AGPL/FastSAM licensing risk.

---

## 5. Recommendation and next steps (no training yet)

1. **Unblock G-001 first:** Once `C-001` merges and `PHOTOS` (20–30 consented gym photos from 3+ gyms) arrive, build the evaluation harness (`src/detect/metrics.ts`, `tools/cv/`) and record the classical baseline before touching ML.
2. **Keep segmentation & classification separate:** Train G-004 as a 2-class instance segmenter (`hold`, `volume`) for maximum recall and clean licensing; tackle hold type & facing in G-006 with a calibrated crop classifier (leaving `unknown` honest when unsure).
3. **G-004 stack:**
   - **Train/export:** PyTorch + MMDetection (`RTMDet-Ins-tiny`, Apache 2.0) → ONNX via MMDeploy → FP16 + INT8 quantization (measure mask AP drop on held-out gyms; require explicit user approval before any paid/long training run).
   - **Ship:** `onnxruntime-web` (MIT) in a Web Worker, lazy-loaded, model cached in IndexedDB, WASM SIMD baseline on iPhone Safari, feature-detected WebGPU only after real-iPhone verification, automatic fallback to G-003.
   - **Fallback model:** `RF-DETR-Seg-Nano` (Apache 2.0) if `RTMDet-Ins-tiny` cannot clear G-004's recall/precision bar on held-out gyms.
4. **Cross-agent notes recorded in `TASKS.md`:**
   - For **C-009** (static deploy): consider COOP/COEP headers (`same-origin` / `require-corp`) if multi-threaded WASM is desired for G-004; single-threaded SIMD works without them.
   - Do **not** add `onnxruntime-web` to `package.json` yet—request it when G-004 transitions from `BLOCKED` to `READY`.

### Open questions requiring user decision before G-004
1. **Training budget & hardware:** Confirm when/where training is approved (local GPU vs paid cloud run).
2. **Dataset sourcing:** Confirm whether to license/collect owned gym photos exclusively, or audit and use CC BY 4.0 Roboflow datasets (`Blackcreed` / `climbtag`) with attribution.
3. **iPhone target floor:** Which oldest iPhone / iOS version must run the learned detector smoothly (determines `tiny` vs `s` and `640` vs tiled input)?
