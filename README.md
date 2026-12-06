# AI Debate Arena 2.0 · Free Edition

Web app statis untuk mengelola debat ChatGPT vs Gemini dengan alur **copy-paste manual**, lima juri manual, penyimpanan lokal, dan ekspor hasil.

## Fitur v2.0

- Debat dinamis: tidak ada tahapan pidato kaku; setiap giliran menanggapi transkrip terbaru.
- Atur nama peserta, model/versi yang digunakan, dan posisi PRO/CONTRA.
- Generator prompt debat dinamis dan prompt moderator netral.
- Tombol salin prompt dan kolom untuk menempel jawaban asli dari ChatGPT atau Gemini.
- Lima juri manual dengan prompt penilaian independen dan Unanswered Argument Rule.
- Rubrik 5 kriteria: logika, bukti, responsiveness, strategi/pengembangan, dampak/persuasi (0–20 masing-masing).
- Perhitungan rata-rata, rekap juri, dan pemenang akhir.
- Riwayat pertandingan, edit respons, ekspor Markdown, serta backup/import JSON.
- Penyimpanan otomatis di browser menggunakan `localStorage`.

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

Kamu juga bisa membuka `index.html` langsung, tetapi server lokal lebih disarankan agar fitur clipboard bekerja konsisten.

## Deploy gratis ke GitHub Pages

Semua file aplikasi berada di root folder, jadi tidak memerlukan proses build atau API key.

1. Buat repository baru di GitHub, misalnya `ai-debate-arena`.
2. Ekstrak ZIP di komputer.
3. Di repository GitHub, pilih **Add file → Upload files**.
4. Unggah file berikut ke root repository:
   - `index.html`
   - `styles.css`
   - `app.js`
   - `logo.svg`
   - `README.md` (opsional)
5. Klik **Commit changes**.
6. Buka **Settings → Pages**.
7. Pada **Build and deployment**, pilih **Deploy from a branch**.
8. Pilih branch `main` dan folder `/(root)`, lalu klik **Save**.
9. Tunggu GitHub Pages selesai menerbitkan situs. URL biasanya berbentuk `https://USERNAME.github.io/ai-debate-arena/`.

Jika GitHub menampilkan proses Pages pertama kali, tunggu beberapa menit lalu muat ulang halaman Settings → Pages.

## Deploy gratis ke Vercel

1. Unggah file proyek ke repository GitHub.
2. Masuk ke Vercel dan pilih **Add New → Project**.
3. Impor repository tersebut.
4. Karena ini aplikasi statis, pilih framework **Other** dan biarkan Build Command serta Output Directory kosong jika Vercel meminta konfigurasi.
5. Deploy.

GitHub Pages direkomendasikan untuk versi ini karena tidak membutuhkan build step.

## Privasi dan backup

- Semua pertandingan tersimpan di `localStorage` browser.
- Membersihkan data situs/browser dapat menghapus riwayat.
- Gunakan tombol ikon ekspor di header untuk mengunduh backup JSON.
- Gunakan **Impor cadangan JSON** di bagian bawah untuk memulihkan data.
- Jangan menempelkan data rahasia atau informasi pribadi ke prompt AI eksternal.

## Protokol debat dinamis

- Minimum 3 giliran terjawab per tim sebelum final exchange dapat dimulai.
- Maksimum 5 giliran per tim.
- Setelah minimum tercapai, moderator mengevaluasi pengulangan, perkembangan, dan argumen penting yang belum dijawab.
- Final exchange memberi satu kesempatan terakhir kepada masing-masing tim.
- Debat baru dapat diserahkan ke juri setelah final exchange selesai dan ditutup.
- Argumen baru tidak menghapus dropped arguments.

## Unanswered Argument Rule

Juri melacak argumen penting dan mengklasifikasikannya sebagai dijawab, dijawab sebagian, atau dropped. Argumen baru dinilai secara terpisah. Dropped argument tidak otomatis menentukan pemenang; juri menilai validitas, signifikansi, dan relevansinya. Fokus penilaian adalah siapa yang memenangkan pertukaran argumen, bukan jumlah argumen.

## Rubrik penilaian juri

Setiap juri memberi skor 0–20 untuk:

1. Logika & konsistensi
2. Bukti & akurasi
3. Sanggahan & respons
4. Relevansi & kedalaman
5. Kejelasan & persuasi

Total maksimal adalah 100 poin per tim. Hasil akhir adalah rata-rata total skor dari juri yang sudah menyelesaikan penilaian. Untuk hasil final v1.0, kelima juri harus menyelesaikan semua skor.

## Struktur file

```text
ai-debate-arena/
├── index.html
├── styles.css
├── app.js
├── logo.svg
└── README.md
```

## Catatan versi

Versi 1.0 adalah fondasi manual-first. Fitur lanjutan seperti pengelolaan model API, sinkronisasi cloud, audio, avatar, dan rendering video belum termasuk dalam versi ini.
