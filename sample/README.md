# Night — inline media sample

This folder is a reference sample for MDWeave’s Markdown media previews. The source lines stay editable, while local images and videos render directly beneath them with the bracketed text as a small footer.

[Assistir night.mp4](videos/night.mp4)

![night, quatro quadros: gancho, demo, prova, cartão final](images/unhook/night-stills.png)

## How it works

- `![alt text](path/to/image.png)` renders an image and uses the alt text as its footer.
- `[label](path/to/video.mp4)` renders a video player and uses the label as its footer.
- `[label](path/to/image.png)` renders an image as well.
- Relative paths resolve from the Markdown file’s folder. `http(s)` media uses the remote URL directly.
- Images and videos are fetched through the GitHub API, so private repositories work with a token that can read contents.
