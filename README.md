# AI Debate Arena · Two-Mode Platform

AI Debate Arena menyediakan dua pengalaman pertandingan dalam satu platform: **Debat Manual** dan **Fully AI-Driven Debate System**. Setiap kunjungan baru dimulai dari halaman pemilihan mode.

## Dua mode debat

### 1. Debat Manual

- Pengguna bebas mengatur jenis peserta Team A dan Team B secara terpisah: manusia, AI eksternal melalui copy-paste manual, atau peserta khusus.
- Tidak ada panggilan AI API eksternal dari alur manual.
- Rencana babak disarankan secara lokal dari topik dan konteks, lalu dapat diubah pengguna.
- Setiap pertandingan memiliki minimal 5 babak; UI saat ini mendukung 5–9 babak.
- Setiap babak memberi satu giliran kepada Team A dan satu giliran kepada Team B. Tim yang membuka babak bergantian.
- Lima juri manual tetap menilai kedua tim dengan lima indikator yang sama.

### 2. Fully AI-Driven Debate System

- Target sistem: satu AI Moderator, dua AI Debaters, AI Debate Planner, dan lima AI Judges independen.
- Setiap juri menilai semua lima indikator; indikator tidak dibagi antarjuri.
- AI planner akan menyusun minimal 5 babak sesuai kompleksitas topik.
- Seluruh request AI akan melewati satu scheduler global ZytroAPI.

**Status:** halaman kesiapan mode AI sudah tersedia, tetapi eksekusi pertandingan otomatis belum aktif. Adapter ZytroAPI, scheduler global, orchestrator, dan pengujian end-to-end harus selesai sebelum mode ini menjalankan request provider. Tidak ada request berbayar yang dikirim oleh halaman kesiapan.

### Navigasi

- Logo/brand kembali ke pemilihan mode.
- Menu **Ganti mode** dapat berpindah langsung ke Debat Manual atau Fully AI-Driven, atau membuka halaman pemilihan mode.
- Riwayat dan Video Production Studio tetap menjadi bagian bersama dari platform.

Dokumen keputusan resmi: [Two-Mode Platform Decisions](./docs/TWO_MODE_PLATFORM_DECISIONS.md).

## Fitur v2.0

- Antarmuka arena diperbarui dengan visual dark-glass, aksen violet/cyan, responsif untuk desktop dan mobile, serta panel konfigurasi dan protokol pertandingan.

- Debat satu mosi dengan pertukaran argumen dinamis, bukan pidato yang kaku per ronde.
- Pernyataan pembuka membangun kasus awal; setiap giliran berikutnya wajib menanggapi setidaknya satu argumen spesifik dari tim lawan.
- Atur nama peserta, model/versi yang digunakan, serta posisi PRO/CONTRA.
- Prompt moderator untuk memilih CONTINUE, FINAL_EXCHANGE, atau CLOSE.
- Kesempatan debat dijaga seimbang: minimal 3 respons utama per tim dan jumlah respons yang sama sebelum CLOSE atau FINAL_EXCHANGE.
- Maksimal 5 respons utama per tim. Final exchange memberi satu respons terakhir kepada masing-masing tim.
- CLOSE dapat dipilih setelah moderator menilai debat cukup dan kesempatan kedua tim seimbang. Pengguna mengonfirmasi keputusan moderator di aplikasi.
- Lima juri manual dengan prompt penilaian independen dan Unanswered Argument Rule.
- Rubrik 5 kriteria: logika & konsistensi, bukti & akurasi, responsiveness & sanggahan, strategi & pengembangan, dampak & persuasi (0–20 masing-masing).
- Perhitungan rata-rata, rekap juri, dan pemenang akhir.
- Riwayat pertandingan, edit respons, ekspor Markdown, serta backup/import JSON.
- Penyimpanan otomatis di browser menggunakan `localStorage`.

## Protokol debat dinamis untuk pertandingan lama

1. Tim pembicara pertama menyampaikan opening statement untuk membangun definisi, tesis, dan argumen utama.
2. Giliran berikutnya bergantian. Setiap tim harus menanggapi setidaknya satu argumen spesifik dari lawan, bukan sekadar menyampaikan pidato baru.
3. Argumen baru tetap boleh diperkenalkan jika relevan, tetapi tidak menghapus argumen lama yang belum dijawab.
4. Setelah masing-masing tim memiliki minimal 3 respons dan jumlah responsnya seimbang, moderator mengevaluasi:
   - **CONTINUE:** debat masih berkembang atau masih ada argumen penting yang perlu dijawab.
   - **FINAL_EXCHANGE:** masing-masing tim mendapat satu respons terakhir untuk benturan paling penting.
   - **CLOSE:** debat dapat ditutup jika kesempatan seimbang, tidak ada argumen inti yang masih membutuhkan kesempatan balasan yang wajar, dan pertukaran berikutnya cenderung mengulang poin.
5. Maksimal 5 respons utama per tim. Jika jumlah respons kedua tim belum seimbang, debat harus dilanjutkan untuk memberi kesempatan yang setara.
6. Debat hanya masuk ke panel juri setelah ditutup melalui keputusan moderator atau setelah final exchange selesai dan ditutup.

## Unanswered Argument Rule

Juri melacak setiap argumen penting dan mengklasifikasikannya sebagai **answered**, **partially answered**, atau **dropped**. Argumen baru dinilai secara terpisah dan tidak menghapus argumen lawan yang belum dijawab. Dropped argument tidak otomatis menentukan pemenang; juri menilai validitas, signifikansi, dan relevansinya terhadap mosi. Fokus penilaian adalah kualitas benturan argumen, bukan jumlah argumen.

## Rubrik penilaian juri

Setiap juri memberi skor 0–20 untuk:

1. Logika & konsistensi
2. Bukti & akurasi
3. Responsiveness & sanggahan
4. Strategi & pengembangan
5. Dampak & persuasi

Total maksimal adalah 100 poin per tim. Semua lima juri harus menyelesaikan penilaian sebelum hasil akhir ditampilkan.

## Yang tidak dilakukan aplikasi

- Tidak memanggil OpenAI API, Gemini API, atau API penyedia AI lainnya.
- Tidak mengotomatisasi browser atau mengambil jawaban dari ChatGPT/Gemini.
- Tidak membuat skor atau jawaban AI palsu. Semua respons dan nilai harus dimasukkan oleh pengguna dari AI yang benar-benar digunakan.
- Tidak mengirim data pertandingan ke server. Data tersimpan di browser perangkat ini.

## Menjalankan secara lokal

Persyaratan: browser modern. Python 3 hanya diperlukan untuk menjalankan server lokal sederhana.

1. Ekstrak ZIP.
2. Buka terminal di folder hasil ekstrak.
3. Jalankan:

   ```bash
   python3 -m http.server 8080
   ```

4. Buka `http://localhost:8080` di browser.

## Deploy gratis ke GitHub Pages

Semua file aplikasi berada di root folder dan tidak memerlukan proses build atau API key.

1. Unggah file proyek ke root repository GitHub.
2. Buka **Settings → Pages**.
3. Pada **Build and deployment**, pilih **Deploy from a branch**.
4. Pilih branch `main` dan folder `/(root)`.
5. Simpan dan tunggu GitHub Pages selesai menerbitkan situs.

## Privasi dan backup

- Semua pertandingan tersimpan di `localStorage` browser.
- Membersihkan data situs/browser dapat menghapus riwayat.
- Gunakan tombol ekspor di header untuk mengunduh backup JSON.
- Gunakan **Impor cadangan JSON** di bagian bawah untuk memulihkan data.
- Jangan menempelkan data rahasia atau informasi pribadi ke prompt AI eksternal.

## Arsitektur dua mode

Keputusan produk, struktur data bersama, aturan babak adaptif, batas mode AI, dan status implementasi tercatat di [docs/TWO_MODE_PLATFORM_DECISIONS.md](./docs/TWO_MODE_PLATFORM_DECISIONS.md).

## Video Production Studio (Phase 1–12 renderer, resumability, performance, operations, and qualification foundations integrated; production sign-off in progress)

Spesifikasi teknis dan roadmap implementasi Video Production Studio tersedia di:
- [Video Production Studio Technical Specification V1.0](./docs/VIDEO_PRODUCTION_SPEC_V1.md)
- [Video Production Studio Implementation Plan](./docs/VIDEO_PRODUCTION_IMPLEMENTATION_PLAN.md)
- [Phase 6 QA and Production Rollout Readiness](./docs/PHASE6_QA_READINESS.md)
- [Real Media Pilot: provider qualification and first production run](./docs/REAL_MEDIA_PILOT.md)

Phase 1 menambahkan antarmuka Studio, katalog contoh avatar dan voice profile, draft project lokal, scene planner, scene overrides, dan output profile. Phase 2 menambahkan backend Node.js/TypeScript + Fastify, JWT verification, PostgreSQL migrations, Redis/BullMQ maintenance jobs, private S3-compatible storage, signed upload/download URLs, ownership checks, dan project lifecycle API. Sinkronisasi ke backend tetap eksplisit dan hanya mengirim pertandingan yang dipilih. Phase 3 menambahkan evaluasi respons dengan lima juri independen, penyimpanan hasil, retry per juri, dan input manual. Phase 4 menambahkan adapter TTS/avatar berbasis kontrak JSON, katalog voice/avatar yang dapat dikurasi, voice preview, antrean pembuatan audio dan talking-avatar clip, timing alignment, private asset storage, cache hash, dan batas biaya. Tidak ada vendor media yang dipilih secara default; provider dan katalog harus dikonfigurasi operator. Phase 5 menambahkan Remotion renderer untuk preview/final MP4, subtitle SRT, thumbnail, antrean background, serta private output assets. Renderer menolak scene yang kehilangan audio/avatar atau narasi moderator wajib. Phase 6 menjalankan regression QA untuk migrasi data lama, backup, preview scene selection, dan validasi lip-sync. Integrasi Remotion mengonsumsi score card lima juri per respons dan final verdict dari lima juri pertandingan yang sudah lengkap; verdict tetap pending jika data tidak lengkap. Listener reaction kini mendukung unggahan klip MP4 yang dipetakan ke avatar, tim, dan ekspresi, dengan konfirmasi hak penggunaan. Camera engine mendukung shot preset, framing, gerak kamera, two-shot, argument overlay, cross-dissolve, dan fade-to-black. Phase 7 menambahkan upload music bed MP3/WAV dengan konfirmasi hak komersial, voice gain, music level, automatic voice ducking, serta fade-in/fade-out yang mengikuti timeline ucapan. Musik tetap opsional dan tidak diganti otomatis jika pengguna belum mengunggah track. Phase 8 menambahkan pemeriksaan otomatis output MP4 melalui FFprobe/FFmpeg: H.264/AAC, 1080p30, durasi, sinkronisasi stream, full decode, audio silence/clipping guardrails, integritas thumbnail PNG, validasi SRT, dan quality report. Render baru dinyatakan selesai setelah seluruh pemeriksaan lulus. Preview singkat menampilkan opening, speaker, listener reaction, response score card, dan final verdict. Phase 9 menambahkan segmented rendering dengan checkpoint privat, verifikasi SHA-256, dan resume setelah worker restart. Phase 10 menambahkan cache media privat berbatas kapasitas, kontrol concurrency berbasis CPU, dan batas durasi render. Phase 11 menambahkan structured worker logs, event history per render, metrik internal ber-token, serta retensi otomatis untuk checkpoint dan event. Phase 12 menambahkan synthetic end-to-end qualification untuk stitching H.264/AAC, thumbnail, SRT, full quality gate, dan simulasi pemulihan worker. Peluncuran produksi tetap ditahan sampai media nyata dari provider Indonesia/Inggris lulus pemeriksaan visual/audio, hak dan consent disetujui, serta autentikasi dan infrastruktur produksi diverifikasi.

## Menjalankan tes

Phase 1 frontend smoke tests (Node.js 18+):

```bash
node --test tests/video-studio-phase1.test.cjs
```

Phase 6 regression tests (Node.js 20+):

```bash
node --test tests/video-studio-phase6.test.cjs
```

Phase 2 API (Node.js 22+), dari folder `api/`:

```bash
npm install
npm run typecheck
npm test
npm run build
```

Lihat [API README](./api/README.md) untuk menjalankan PostgreSQL, Redis, MinIO, migrasi database, API, dan worker secara lokal.

## Struktur file

```text
ai-debate-arena/
├── index.html
├── styles.css
├── app.js
├── logo.svg
├── frontend-modules/
│   ├── api-client.js
│   ├── avatar-library.js
│   ├── video-studio-schema.js
│   ├── video-studio.js
│   └── video-studio.css
├── docs/
│   ├── VIDEO_PRODUCTION_SPEC_V1.md
│   └── VIDEO_PRODUCTION_IMPLEMENTATION_PLAN.md
├── api/
│   ├── src/
│   │   ├── providers/
│   │   │   ├── judge/
│   │   │   └── media/
│   │   ├── renderer/
│   │   │   └── judging.ts
│   │   ├── services/
│   │   │   ├── evaluations.ts
│   │   │   └── media-generation.ts
│   │   └── db/migrations/
│   ├── test/
│   │   └── judging.test.ts
│   ├── package.json
│   └── README.md
├── docker-compose.video-studio.yml
├── tests/
│   ├── video-studio-phase1.test.cjs
│   ├── video-studio-phase3.test.cjs
│   ├── video-studio-phase4.test.cjs
│   └── video-studio-phase6.test.cjs
└── README.md
```

## Catatan versi

Versi 2.0 adalah versi manual-first dengan debat dinamis, moderator, final exchange, dan lima juri. Phase 2 menambahkan fondasi API dan penyimpanan privat. Phase 3 menambahkan response-level AI judges; Phase 4 menambahkan fondasi adapter TTS/avatar dan media generation yang tetap dikunci sampai provider, katalog berlisensi, dan batas biaya dikonfigurasi. MP4 renderer berada di Phase 5. Phase 6 sedang menjalankan QA dan belum menyetujui production rollout.
