---
name: wizardingcode-design-media
description: "Makes and places a new site's generated pictures and a section's scroll clip: the list from the page's slots, a character kept the same, each piece at its slot's ratio, an inventory."
disable-model-invocation: true
---

# Design media

## When

On `surface` or `world`, inside the crew's build phase, at step 4 of `wizardingcode-design-build`, where a page's pictures are generated with a tool or a section holds a clip the scroll drives. A page whose pictures are all the project's own, with no such clip, does not read this skill. The film a site opens on is `wizardingcode-design-film`'s.

## Inputs

The contract, `design/copy.md`, the tokens, the page as built still, `references/prompts.md`, `references/clip.md`. An image tool and a video tool where the session has them, and `ffmpeg`.

## Steps

1. **The list.** Write `design/media.md` before anything is generated: one row for each slot of the page, with the file's name, still or clip, the slot's width, height and ratio, and what the piece must show. The slot decides the measure, never the tool. A clip goes only where the visitor stops, the first screen or one showcase section: one or two a page.
2. **The tool and the price.** Find what this session has and say it. A recurring character needs a tool that takes more than one reference picture with a prompt. Where the tool takes none, the session says so, and prefers pictures with no recurring character: objects, places, abstract forms. Say how many generations the list asks for. Each paid generation has its price said and the user's yes, as `wizardingcode-design-film` has them. For a clip the scroll drives, sound is off, since such a clip never plays any. Where the tool has a cheaper variant, test the motion on it first. Where the tool says which account it is signed in to and what is left on it, say both in the conversation: an account's name can be an address, and it is never written into the inventory.
3. **The sheets.** Only for a character that recurs. The cast sheet first: every character in one picture, from the front, neutral, at one scale, on a flat ground. The model sheet second: one character from several sides, with its expressions. Then every scene is made against both, handed to the tool as reference pictures. This alone makes one character read as the same one across nine pictures. The character is an invented one, never a real person's likeness.
4. **The prompts.** From `references/prompts.md`, for a still and for a clip.
5. **The clip.** From `references/clip.md`: the prompt's rules, the encode, the markup, the engine and its self-check. The user's own footage takes the same path, from the encode on.
6. **The apply.** A piece exists when it is on the page as its slot asked. A piece that came back at another ratio is made again: never stretched, and never cropped by eye, which cuts a figure at the head or the feet. Every picture has its real `width` and `height`, so the page does not jump as it loads. Lazy loading below the first screen, and never on the first screen's picture. An `alt` that says what the picture shows, empty only for decoration. `object-fit: cover` for a scene that may lose its edges, `contain` for a whole figure, a mark or anything that must not be cut. The picture sits on the side the design gave it, centred against its column of text, with the room around it the slot had. Where the page reveals its parts as they arrive, a new picture arrives as its neighbours do; where the page has no reveal, none is invented for a picture. As starting points, the source's: 200 KB for a picture of the content, 400 KB for a first screen's scene. Where step 9 of `wizardingcode-design-build` differs, it stands.
7. **The inventory.** Write `raw/inventory.md`: one row for each piece made, with its file, its measure, its weight, what it is for, the tool, and the prompt that made it. A piece is made again more often than expected, and then starts from the prompt that worked. The masters at full size stay in `raw/` beside it.
8. **The check before the gates.** No clip of `references/clip.md` carries `autoplay`, `loop` or `controls`. Every frame of each clip is a keyframe, by the command of `references/clip.md`. Nothing on the page is stretched. Every applied piece has its row in the inventory. No paid generation was made without its yes. Say what was found and what was fixed.

## What stays the user's

A page with generated pictures and no film never reads `wizardingcode-design-film`, so its rules stand here in full:

- The yes before a price is the user's own message in this conversation, given for this piece at this price. No standing rule, no earlier yes, no yes to the count of step 2 and no answer of a validator or of another agent stands for it.
- Every attempt is priced and approved by itself, a retry included, and a piece made again at another ratio included. Say the total spent so far each time.
- With nobody present, stop before the first paid generation, and say what the page gets instead: the project's own pictures, an open archive's, or a drawing in code.
- The session never signs up to a service, never enters payment details and never buys credits.
- The likeness: a real person's face, body or voice only where the user says in this conversation that the person agreed, with that yes on the item's record, and never a child.
- Invented proof: a generated person is never shown as a customer, a member of staff or a witness, and a generated picture never shows the client's product as what it is not.
- What is not the client's: no other brand's mark, product or building, no third party's picture as a reference, no living artist's or studio's name as a style in a prompt.
- What leaves the machine: before a reference picture or a photo is sent to a tool, the session says what is sent and to which service, and the user says yes. A photo of a person is personal data.
- A tool's key is never written into a file of the project, a prompt, a commit or the site's code.

## What stays in

`raw/` is named in the project's ignore file before the first piece is saved. Masters, prompts and the inventory never enter a commit or a folder the site ships. The skill installs nothing: a missing `ffmpeg` is said, and the user decides. It deploys nothing.

## Output

`design/media.md`; the pieces among the site's assets, each applied; `raw/inventory.md` and the masters, which do not ship; what the check found.

## Done when

Every slot of `design/media.md` holds its piece at its ratio, the check of step 8 is run with its findings fixed or said, and `wizardingcode-design-build` goes on from its step 5.
