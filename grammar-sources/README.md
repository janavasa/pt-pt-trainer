# Local PT-PT Grammar Sources (`/grammar-sources/`)

Drop your own **`.md`** or **`.pdf`** European Portuguese (PT-PT) study files directly into this folder — for example, personal lesson notes, grammar handouts, verb tables, and vocabulary sheets.

## How It Works

- **`pt_pt_canon.md`** provides the baseline European Portuguese (PT-PT) vs. Brazilian Portuguese (PT-BR) reference rules.
- Every `.md` and `.pdf` file in this folder (excluding this `README.md`) is **automatically loaded** by the app and injected with **Priority 1** into:
  - **Step 1:** Chunk Extraction, Custom Chunk Explanation, and `"Ask about this phrase"` Q&A
  - **Step 3:** Selective Review, Clarification Replies, and `"Ask about this correction"` Q&A
- When you add new files to `/grammar-sources/` while the app is running, click **`PT-PT Grounded`** in the top bar and hit **Refresh Folder** (or reload the page) to pick them up immediately.
- You can also upload `.md` or `.pdf` files directly inside the app via **`PT-PT Grounded` → `Upload .md / .pdf Grammar Source`**; uploaded files are saved persistently in your browser's local IndexedDB storage.
