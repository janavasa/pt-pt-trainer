# Active Phrase & Pronunciation Trainer (PT-PT)

A local-first web application for learners of **European Portuguese (PT-PT)** that turns authentic Portuguese input (pasted text or photos of textbook pages / handwritten notes) into active personal sentences, Lisbon-standard shadowing guides, tightly paced audio drills, and Obsidian-ready Markdown notes.

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. *(Optional)* Create a `.env` file from `.env.example` and add your Gemini API key:
   ```env
   VITE_GEMINI_API_KEY=your_gemini_api_key_here
   ```
   You can also enter or update your Gemini API key directly in the app's **API Settings** modal (stored locally in `localStorage`).
3. Start the local dev server:
   ```bash
   npm run dev
   ```
4. Open the local URL shown in the terminal (default: `http://localhost:5173`).

## 5-Step PT-PT Workflow

1. **Step 1 — Extraction & Proficiency Setup:** Choose CEFR level (`A1`–`B2`, default `A2`), paste PT-PT text or upload a photo for Gemini Vision OCR, extract 5–6 high-frequency PT-PT chunks, and select 3 to practice.
2. **Step 2 — Written Practice:** Review CEFR-calibrated PT-PT usage notes and variations, refresh personal journaling questions if needed, and write at least 3 original PT-PT sentences per chunk (9 total).
3. **Step 3 — Selective Review & Override:** Flags only meaning-blocking errors or PT-PT norm violations using Socratic hints in English while allowing intentional advanced grammar. Every flag includes a **"Keep my original sentence"** override. Pick 1 favorite sentence per chunk (3 total).
4. **Step 4 — Clean Shadowing Guide:** Distraction-free pronunciation cards showing underlined stressed syllables (`<u>...</u>`), `/` thought pauses, and Lisbon standard PT-PT IPA (`ˈ`).
5. **Step 5 — Audio Drill & Obsidian Export:** Synthesizes European Portuguese speech via Gemini TTS (`gemini-2.5-flash-preview-tts`) in **Natural Pace** (default) or **Slow & Clear (0.85x)**, provides individual players plus a tightly paced sequential full drill (`Sentence → Short Pause → Repeat`), `.wav` audio download, and full Obsidian Markdown copy/download.
