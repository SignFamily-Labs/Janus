# Janus art: image prompts

The site turns any image into the blue-and-cream engraved look by itself, so the art only needs to be a **clean, high-contrast black-and-white subject on a pure black background**. Generate these with any image model (Midjourney, GPT image, Flux, Ideogram), then send them over or drop them in `site/img/` and set the paths in `site/site.json` under `"art"`.

Rules for every image:
- Pure black background, nothing else in frame.
- Strong side light, deep shadows, bright highlights (the engraving needs contrast).
- No text, no logos, no colour.
- Large, at least 2000 px on the long side, JPG or PNG.

## 1. The Bull (hero, left side) → `site/img/bull.jpg`

> Classical white marble sculpture of a powerful bull's head and shoulders, Roman style, three-quarter view facing right, horns forward, muscular neck, carved stone texture, dramatic hard side lighting from the right, pure black background, high detail, museum photograph, monochrome, wide 4:5

## 2. The Bear (hero, right side) → `site/img/bear.jpg`

> Classical white marble sculpture of a large bear's head and shoulders, Roman style, three-quarter view facing left, mouth slightly open, thick carved fur, dramatic hard side lighting from the left, pure black background, high detail, museum photograph, monochrome, wide 4:5

The Bull faces right and the Bear faces left, so on the home page they face each other across the headline, like the two hands in the reference.

## 3. Janus (page headers and closing band) → `site/img/janus.jpg`

> Classical white marble bust of Janus, the two-faced Roman god, one bearded face looking left and one looking right, joined at the back of the head, carved Roman sculpture, dramatic side lighting, pure black background, high detail, museum photograph, monochrome, wide 16:9

## 4. Optional: logo mark

> Minimal engraved coin emblem of a two-faced head in profile, one face left and one right, single line weight, flat vector, black on white, no text, centered, square

(The logo will be redrawn as clean vector from whichever version you like best.)

## Turning them on

```json
"art": { "bull": "img/bull.jpg", "bear": "img/bear.jpg", "janus": "img/janus.jpg" }
```

Until the paths are set, the site shows the placeholder coins.
