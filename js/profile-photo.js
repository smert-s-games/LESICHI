(function () {
  "use strict";

  function validate(file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 6 * 1024 * 1024) {
      throw new Error("Выбери JPEG, PNG или WebP до 6 МБ.");
    }
  }

  async function square(file, edge = 256) {
    validate(file);
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch { throw new Error("Не удалось открыть фото. Попробуй другое изображение."); }
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = edge;
      const size = Math.min(bitmap.width, bitmap.height);
      canvas.getContext("2d").drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, edge, edge);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .85));
      if (blob?.type !== "image/webp") throw new Error("Браузер не смог подготовить фотографию.");
      return blob;
    } finally { bitmap.close(); }
  }

  window.LesichiProfilePhoto = { square, validate };
})();
