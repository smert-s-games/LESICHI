(function () {
  "use strict";

  const section = document.getElementById("speaker-profile");
  const form = document.getElementById("speaker-editor-form");
  const fields = form.querySelector("fieldset");
  const note = document.getElementById("speaker-editor-state");
  const retry = document.getElementById("speaker-editor-retry");
  const photo = document.getElementById("speaker-photo-preview");
  const input = document.getElementById("speaker-photo-file");
  const remove = document.getElementById("speaker-photo-remove");
  const publicLink = document.getElementById("speaker-public-profile-link");
  const names = ["profile_name", "origin", "bio", "topic", "languages", "intro_video"];
  let db;
  let profile;
  let loading = false;
  let replacement;
  let removePhoto = false;
  let previewUrl;
  let stagedPhoto;

  function showPhoto() {
    const url = previewUrl || (!removePhoto && profile && LesichiSpeakerMedia.photo(profile));
    if (url) photo.src = url;
    else photo.removeAttribute("src");
    photo.hidden = remove.hidden = !url;
  }

  function discardSelection() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    replacement = previewUrl = null;
    stagedPhoto = null;
    input.value = "";
  }

  function show(row) {
    profile = row;
    discardSelection();
    removePhoto = false;
    names.forEach(name => { form.elements[name].value = row[name] || ""; });
    form.elements.profile_name.placeholder = row.name;
    publicLink.href = "speakers.html?id=" + encodeURIComponent(row.id);
    publicLink.hidden = !row.is_active;
    showPhoto();
  }

  async function load() {
    if (!db || loading) return;
    loading = fields.disabled = true;
    retry.hidden = true;
    note.textContent = "Загружаем карточку…";
    try {
      const result = await db.rpc("my_speaker_profile");
      if (result.error || !result.data) throw result.error || Error();
      show(result.data);
      fields.disabled = false;
      note.textContent = result.data.is_active ? "" : "Карточка появится в списке, когда администратор её опубликует.";
    } catch {
      note.textContent = "Не удалось открыть карточку спикера.";
      retry.hidden = false;
    } finally { loading = false; }
  }

  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    try {
      LesichiProfilePhoto.validate(file);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      replacement = file;
      stagedPhoto = null;
      previewUrl = URL.createObjectURL(replacement);
      removePhoto = false;
      showPhoto();
      note.textContent = "Фото будет опубликовано после сохранения.";
    } catch (error) {
      input.value = "";
      note.textContent = error.message;
    }
  };

  remove.onclick = () => {
    discardSelection();
    removePhoto = true;
    showPhoto();
    note.textContent = "Фото будет убрано после сохранения.";
  };

  form.onsubmit = async event => {
    event.preventDefault();
    if (!profile || fields.disabled) return;
    const values = Object.fromEntries(names.map(name => ["p_" + name, form.elements[name].value.trim()]));
    if (values.p_intro_video) {
      const video = LesichiSpeakerMedia.video(values.p_intro_video);
      if (!video) {
        note.textContent = "Добавь ссылку YouTube или прямую HTTPS-ссылку на MP4.";
        form.elements.intro_video.focus();
        return;
      }
      values.p_intro_video = video.url;
    }
    const files = db.storage.from("speaker-photos");
    const before = profile.photo_path;
    fields.disabled = true;
    note.textContent = "Сохраняем карточку…";
    try {
      if (replacement && !stagedPhoto) {
        const blob = await LesichiProfilePhoto.square(replacement, 512);
        const path = profile.id + "/" + crypto.randomUUID() + ".webp";
        const upload = await files.upload(path, blob, { contentType: "image/webp", cacheControl: "31536000" });
        if (upload.error) throw upload.error;
        stagedPhoto = path;
      }
      const result = await db.rpc("save_my_speaker_profile", {
        ...values, p_photo_path: stagedPhoto || (removePhoto ? null : before),
        p_expected_photo_path: before
      });
      if (result.error || !result.data) throw result.error || Error();
      show(result.data);
      note.textContent = "Карточка сохранена.";
      if (before && before !== profile.photo_path) files.remove([before]).catch(() => {});
    } catch (error) {
      note.textContent = error?.code === "P0001" ? error.message
        : "Не удалось сохранить карточку. Введённые данные остались в форме.";
    } finally { fields.disabled = false; }
  };

  retry.onclick = load;
  section.addEventListener("toggle", () => { if (section.open && !profile) load(); });
  window.LesichiSpeakerEditor = {
    open(client) {
      db = client;
      section.hidden = false;
      if (location.hash === "#speaker-profile" && !section.open) {
        section.open = true;
        section.scrollIntoView();
      }
      if (section.open && !profile) load();
    }
  };
})();
