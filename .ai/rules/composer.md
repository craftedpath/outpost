---
paths:
  - 'desktop/src/{App.jsx,Composer*.jsx,composer*.js,MessageAttachments.jsx}'
---

# Composer

## Accept images and readable files in the composer
The chat composer attaches images and other readable files through the plus menu, drag-and-drop onto the composer, or paste. Do not keep a text-only file accept list or read images with `file.text()`. Send image data URLs as Pi `{ type: "image", data, mimeType }` parts so agents can see them. Keep the plus menu as Attach files only, and do not reserve an empty attachment row. When chips are present, render them above the composer input, not between the input and the toolbar. Persist `attachments` and `images` on the sent user message and on steering-queue rows. Render those files in the conversation above the text — image previews for images, name chips for other files — including ComposerQueue steering rows.

## A 44px input, with no click forwarding
The textarea and its wrapper are at least 44px tall, so clicks below the text focus it naturally. Do not attach a composer-wide click-to-focus handler.

## Keep search expanded for a single model provider
When the model catalog has one provider, show the full search field immediately and reserve its own row above the models. Do not show the collapsed search icon or a Close search action. Clear and Escape empty the query while keeping the field expanded. Preserve the collapsible search and provider rail for multiple providers.
