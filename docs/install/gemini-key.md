# Get a Gemini API key (optional)

What's for Supper works out of the box **without** a Gemini API key. Without AI, your household can still create recipes manually, save original recipe photos, upload real dish cover photos, save PDF recipe cards and website links, share `.txt` recipes, vote in Discovery, plan the week, host dinners, cook in Cook's Mode, manage groceries, and use keyword search.

Adding an optional Google Gemini API key enables **Automatic Recipe Reading**: AI extraction from photos, PDFs, and websites, recipe-from-description, illustrated dish covers, and meaning-based search.

## Setup during install (or skip for now)

1. To run **without AI**, press **Enter** when `bash setup.sh` asks for **Gemini API key**.
2. To enable **Automatic Recipe Reading**, open [Google AI Studio — API keys](https://aistudio.google.com/app/apikey) and sign in with your Google account.
3. Select **Create API key**. Choose or create a Google Cloud project when prompted.
4. Copy the new key and keep it private. Don't paste it into GitHub issues, chat screenshots, or public files.
5. Paste the key into the hidden prompt when `bash setup.sh` asks for **Gemini API key**. The helper stores it locally in the private `.env` file.

## Add or update a key later

If you started without a key (or need to replace an existing one):

1. Open `.env` privately on your server and set `GEMINI_API_KEY=your-key-here`.
2. Recreate the `api` container from your installation folder so it picks up the updated `.env`:

   ```sh
   docker compose up -d
   ```

   (`docker compose restart` does not reload `.env` changes; `docker compose up -d` recreates `api` with the new environment.)

## Questions, limits, or advanced configuration

**Will it cost anything?** Gemini API usage may incur charges, depending on the models, quotas, and billing settings for your project. Check [Google's pricing](https://ai.google.dev/gemini-api/docs/pricing) before enabling Automatic Recipe Reading.

**Can I lower the cost?** Yes. Choose **No rush** (prepare recipes overnight) in **Profile → Settings** to prepare new recipes in the background, usually overnight. **No rush** captures, hero regeneration, batch fills, and background smart-search updates use Google's discounted Flex and Batch pricing, which Google advertises at about 50% off. Confirm the actual discount in your Google billing console. The illustrated hero photo is the largest cost per recipe. See the [economy runbook](../operations/gemini-batch-and-economy.md).

**What happens if Google quota or billing limits are reached?** Automatic recipe reading pauses gracefully without interrupting Tonight, Planner, Discovery, Cook's Mode, Groceries, or keyword search. Any photos, PDFs, or links you already captured stay saved. Once you have resolved the quota or billing limit in Google AI Studio / Google Cloud, open **Profile → Settings → Automatic recipe reading** in the app and tap **Check again** (or restart the `api` container) to resume.

**Key not working?** Confirm the key belongs to the intended Google Cloud project and that the configured models are available. See [Google's API key guide](https://ai.google.dev/gemini-api/docs/api-key).

**Choosing different models?** The installation includes tested defaults for text, image, and embeddings. Advanced operators can configure `GEMINI_MODEL_ID`, `GEMINI_MODEL_ID_HERO`, and `EMBEDDING_MODEL_ID` in `.env`. Check [available models](https://ai.google.dev/gemini-api/docs/models) before changing them.
