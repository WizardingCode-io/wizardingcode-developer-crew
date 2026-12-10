# A section's clip

A short clip inside a section, bound to its own place on the screen. While it is below the screen it shows its first frame. As it crosses the screen its time follows the scroll, forward and back. It has reached its last frame when it leaves above. A section's clip never plays by itself: the visitor's scroll is its only clock.

The film a site opens on is another thing: a pinned stage of several screens, built by `wizardingcode-design-film`. Use this file for a clip that sits in the flow of the page.

## The markup

```html
<video data-scroll-clip src="assets/clip.mp4" poster="assets/clip-poster.webp"
       muted playsinline preload="auto" disablepictureinpicture
       width="1280" height="720" aria-hidden="true" tabindex="-1"></video>
```

- `muted`: without it a phone refuses to let a script set the clip's time.
- `playsinline`: without it a phone opens its own player over the page at the first touch.
- `preload="auto"`: the script seeks, and seeking needs the file in memory.
- `poster`: the first frame as a picture, there before the clip arrives and all that reduced motion shows.
- The three attributes a clip of this file never carries are named in the skill's step 8. Each fights the scroll: one starts the clip without the visitor, one makes the time jump at the end, one gives the visitor a second clock.

## The engine

The code is the crew's own. Copy it into the project once, and load it once at the end of the page.

```js
// The share of a clip's journey across the screen, from 0 to 1.
// 0: its top is at the bottom edge of the screen, or lower. 1: its bottom is at the top edge, or higher.
function clipProgress(top, height, viewport) {
  const travelled = viewport - top;
  const whole = viewport + height;
  if (!(whole > 0)) return 0;
  return Math.min(1, Math.max(0, travelled / whole));
}

function bindScrollClips() {
  // A visitor who asked for less motion keeps the poster.
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const clips = Array.from(document.querySelectorAll("video[data-scroll-clip]"));
  if (clips.length === 0) return;
  for (const clip of clips) {
    clip.muted = true;
    clip.pause();
  }
  let asked = false;
  const frame = () => {
    asked = false;
    const viewport = window.innerHeight;
    for (const clip of clips) {
      const length = clip.duration;
      if (!Number.isFinite(length) || length <= 0) continue; // its metadata has not arrived
      const box = clip.getBoundingClientRect();
      // Just short of the end: at the very end some browsers draw their own replay control.
      const time = clipProgress(box.top, box.height, viewport) * length * 0.999;
      if (Math.abs(clip.currentTime - time) > 0.02) clip.currentTime = time;
    }
  };
  // One frame of work for one frame of scroll, and none while the page rests.
  const ask = () => {
    if (asked) return;
    asked = true;
    requestAnimationFrame(frame);
  };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("resize", ask, { passive: true });
  for (const clip of clips) clip.addEventListener("loadedmetadata", ask);
  ask();
}

if (typeof document !== "undefined") bindScrollClips();
```

## The encode

To show a frame, a browser decodes forward from the keyframe before it. A section's clip is short, so it can afford every frame as a keyframe, and any position of the scroll then has its exact frame at once:

```
ffmpeg -i raw/clip.mp4 -an -c:v libx264 -pix_fmt yuv420p -g 1 -keyint_min 1 -sc_threshold 0 -crf 26 -movflags +faststart -vf "scale=1280:-2,fps=24" assets/clip.mp4
```

`-g 1` is what matters. The file comes out two to four times the size of an ordinary encode, which is why the budgets below are tight. `-an` drops the sound.

Check it before the page uses it. Every line of this command's count must be for `1`; a count for `0` means some frames are not keyframes and the scroll will stutter:

```
ffprobe -v error -select_streams v:0 -show_entries frame=key_frame -of csv=p=0 assets/clip.mp4 | sort | uniq -c
```

The poster, from the encoded clip so that it matches it:

```
ffmpeg -i assets/clip.mp4 -frames:v 1 assets/clip-poster.webp
```

`wizardingcode-design-film` keeps a keyframe every 8 frames for its film of six seconds at full width. Each number is its own source's, for its own length of clip.

## The budgets

These are the source's, tuned on its maker's sites and not measured by the crew. Take them as starting points.

| | Aim | Ceiling |
| :- | :- | :- |
| Length | 2 to 4 s | 6 s |
| Frames a second | 24 | 30 |
| Width | 1280 | 1600 |
| Weight of one clip | under 900 KB | 1.5 MB |
| Clips on a page | 1 or 2 | 3 |

## The self-check

1. Scroll slowly through the clip: a stutter is the encode.
2. Scroll fast through it: a lag is the weight.
3. Scroll back: a jump at the join means the clip does not end where it began.
4. Load the page already scrolled past the clip: it stands at its last frame.
5. Ask the system for reduced motion and load again: the poster stays, and nothing moves.
