#!/usr/bin/env python3
"""Regenerate pre-generated Bangla MP3s in public/audio/bn/.

Dev-time only (free edge-tts, bn-BD-NabanitaNeural); the shipped site
plays the MP3 files and sends nothing anywhere at runtime.
Usage: pip install edge-tts && python3 scripts/generate-bn-audio.py jobs.json
jobs.json: [{"kind": "meditations|techniques|learning", "id": "...",
             "idx": 0, "text": "বাংলা ..."}]
Existing files >1KB are kept; delete a file to regenerate it.
"""
import asyncio, json, os, sys
import edge_tts

async def one(job, sem):
    out = f"public/audio/bn/{job['kind']}/{job['id']}/{job['idx']:02d}.mp3"
    if os.path.exists(out) and os.path.getsize(out) > 1000:
        return
    os.makedirs(os.path.dirname(out), exist_ok=True)
    rate = "-12%" if job["kind"] == "meditations" else "-5%"
    async with sem:
        await edge_tts.Communicate(
            job["text"], "bn-BD-NabanitaNeural", rate=rate,
            proxy=os.environ.get("https_proxy"),
        ).save(out)
    print(out)

async def main():
    jobs = json.load(open(sys.argv[1]))
    sem = asyncio.Semaphore(4)
    await asyncio.gather(*(one(j, sem) for j in jobs))

if __name__ == "__main__":
    asyncio.run(main())
