/* ==================================================================
   EDIT ME — every word your friend sees lives in this one file.
   Change the text between the quotes, save, commit, push. That's it.
   Use \n inside a message to force a line break. Emojis are fine.
   ================================================================== */
window.GIFT = {
  // Browser tab title (also shows in the link preview on some apps)
  pageTitle: "You've got mail 💌",

  // ---- 1. The envelope --------------------------------------------
  envelope: {
    to: "Our kidloving doctor",
    from: "3 Idiots", // shown smaller, as "From: ..." — leave "" to hide
    seal: "♥", // character on the round seal sticker
    hint: "Tap the envelope to open",
  },

  // ---- 2. The scratch card frame -----------------------------------
  card: {
    kicker: "", // optional small line above the title (off right now)
    title: "Gift Card",
    // Optional text under the scratch area. Both are off (empty) right now.
    hint: "", // e.g. "Scratch with your finger"
    counter: "", // shown after each layer, e.g. "Layers scratched: {n}"
  },

  // ---- 3. The scratch layers (top one first) -----------------------
  // Add or remove entries freely — 1 layer or 20, it just works.
  // "message" is the big text, "small" is the optional fine print.
  // Leave both "" for a blank layer.
  layers: [
    {
      message: "Scratch here to win",
      small: "",
    },
    {
      message: "Scratch harder",
      small: "",
    },
    {
      message: "Oh yeah just like that",
      small: "",
    },
    {
      message: "A little to the left",
      small: "",
    },
    {
      message: "Almost there…",
      small: "",
    },
  ],

  // ---- 4. The prize ------------------------------------------------
  final: {
    title: "Phew. Was it good for you too?", // small, quiet line at the top
    headline: "Congratulations on your new home!", // the main line — leave "" to hide
    label: "Gift card code",
    code: "17001110020241357370446186", // leave "" to show only the image
    image: "", // optional QR code: put e.g. qr.png next to this file and write "qr.png"
    note: "Best retards.",
  },
};
