const creatorKey = 'manhwaspicy-creator-v1';
const creatorId = () => crypto.randomUUID();

async function renderCreator(container) {
  let drafts = [];
  try {
    const stored = JSON.parse(localStorage.getItem(creatorKey));
    if (Array.isArray(stored)) drafts = stored;
  } catch {}
  container.textContent = 'Loading creator drafts…';
  try { drafts = await accessCreatorDrafts(false) ?? drafts; } catch {}
  if (location.hash !== '#creator') return;

  container.innerHTML = `
    <section class="creator">
      <h1>Creator editor</h1>
      <p class="notice">Drafts are saved in this browser. They are private to this browser and do not appear in the public catalog.</p>
      <div class="creator-layout">
        <aside>
          <h2>Series drafts</h2>
          <button type="button" class="chip" id="new-series">New series</button>
          <ul id="series-drafts"></ul>
          <h2>Published series</h2>
          <ul id="published-series"></ul>
        </aside>
        <form id="creator-form">
          <h2>Series details</h2>
          <label>Series title <input name="title" required maxlength="120"></label>
          <div class="creator-fields">
            <label>Genre <select name="genre"><option>Romance</option><option>Fantasy</option><option>Mystery</option><option>Drama</option><option>Action</option><option>Other</option></select></label>
            <label>Status <select name="status"><option>Ongoing</option><option>Completed</option></select></label>
          </div>
          <label>Synopsis <textarea name="summary" rows="3"></textarea></label>
          <label>Cover image <input type="file" id="cover-upload" accept=".jpg,.jpeg,.png,.webp,.gif,.avif"></label>
          <div id="cover-preview"></div>
          <button type="button" class="chip" id="remove-cover" hidden>Remove cover</button>
          <div class="creator-actions">
            <h2>Chapters</h2>
            <button type="button" class="chip" id="add-chapter">Add chapter</button>
          </div>
          <label>Import chapters from ZIP <input type="file" id="chapter-zip" accept=".zip,application/zip"></label>
          <p class="notice">Put each chapter’s images in a separate folder. Folder and page names are sorted numerically, so Chapter 2 comes before Chapter 10. Images at the ZIP root form one chapter.</p>
          <div id="draft-chapters"></div>
          <div class="creator-actions">
            <button type="submit" class="action">Save draft</button>
            <button type="button" class="action" id="publish-series">Publish series</button>
            <button type="button" class="chip" id="delete-draft" hidden>Delete draft</button>
          </div>
          <p id="draft-message" role="status"></p>
        </form>
      </div>
      <dialog id="chapter-preview" aria-labelledby="preview-title">
        <form method="dialog"><button class="chip">Close preview</button></form>
        <article class="reader" style="--light:#ffe1b1;--mid:#a65878;--base:#59436f">
          <h1 id="preview-title"></h1><div id="preview-panels"></div>
        </article>
      </dialog>
    </section>`;

  const get = id => container.querySelector('#' + id);
  const form = get('creator-form');
  const chapterList = get('draft-chapters');
  const message = get('draft-message');
  const dialog = get('chapter-preview');
  const deleteButton = get('delete-draft');
  let activeId;
  let coverUrl = '';
  let published = [];
  const publishButton = get('publish-series');
  let cover;
  let busy = false;
  const chapterPages = new WeakMap();
  const coverInput = get('cover-upload');
  const zipInput = get('chapter-zip');
  const coverPreview = get('cover-preview');
  const removeCover = get('remove-cover');

  function showLocalImage(blob, alt, target) {
    const image = document.createElement('img');
    const url = URL.createObjectURL(blob);
    image.alt = alt;
    image.onload = image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
    target.append(image);
  }

  function renderCover() {
    coverPreview.replaceChildren();
    removeCover.hidden = !cover && !coverUrl;
    if (cover) showLocalImage(cover, 'Series cover preview', coverPreview);
    else if (coverUrl) {
      const image = document.createElement('img');
      image.src = coverUrl;
      image.alt = 'Series cover preview';
      coverPreview.append(image);
    }
  }

  function addChapter(chapter = { title: '', text: '', images: '' }) {
    const fieldset = document.createElement('fieldset');
    fieldset.innerHTML = `
      <legend>Chapter</legend>
      <label>Chapter title <input class="chapter-title" maxlength="120"></label>
      <label>Panel text <textarea class="chapter-text" rows="4" placeholder="Separate panels with a blank line"></textarea></label>
      <label>Page image URLs <textarea class="chapter-images" rows="2" placeholder="One HTTPS image URL per line"></textarea></label>
      <div class="creator-actions">
        <button type="button" class="chip preview-chapter">Preview</button>
        <button type="button" class="chip remove-chapter">Remove chapter</button>
      </div>`;
    fieldset.querySelector('.chapter-title').value = chapter.title;
    fieldset.querySelector('.chapter-text').value = chapter.text;
    fieldset.querySelector('.chapter-images').value = chapter.images;
    chapterPages.set(fieldset, chapter.pages ?? []);
    if (chapter.pages?.length) {
      const count = document.createElement('p');
      count.className = 'notice';
      count.textContent = chapter.pages.length + ' imported page images';
      fieldset.insertBefore(count, fieldset.querySelector('.creator-actions'));
    }
    fieldset.querySelector('.remove-chapter').onclick = () => {
      if (confirm('Remove this chapter from the draft?')) fieldset.remove();
    };
    fieldset.querySelector('.preview-chapter').onclick = () => preview(fieldset);
    chapterList.append(fieldset);
    return fieldset;
  }

  function readChapter(fieldset) {
    return {
      title: fieldset.querySelector('.chapter-title').value.trim(),
      text: fieldset.querySelector('.chapter-text').value.trim(),
      images: fieldset.querySelector('.chapter-images').value.trim(),
      pages: chapterPages.get(fieldset)
    };
  }

  function preview(fieldset) {
    const chapter = readChapter(fieldset);
    get('preview-title').textContent = chapter.title || 'Untitled chapter';
    const panels = get('preview-panels');
    panels.replaceChildren();
    chapter.pages.forEach((page, index) => showLocalImage(page, 'Chapter page ' + (index + 1), panels));
    if (chapter.text) {
      for (const paragraph of chapter.text.split(/\n\s*\n/)) {
        const panel = document.createElement('section');
        const caption = document.createElement('p');
        panel.className = 'panel';
        caption.textContent = paragraph;
        panel.append(caption);
        panels.append(panel);
      }
    }
    for (const line of chapter.images.split('\n').map(line => line.trim()).filter(Boolean)) {
      let url;
      try { url = new URL(line, location.origin); } catch {}
      if (url?.protocol !== 'https:') {
        panels.append(document.createTextNode('Skipped a page URL. Use a valid HTTPS image URL.'));
        continue;
      }
      const image = document.createElement('img');
      image.alt = 'Chapter page';
      image.referrerPolicy = 'no-referrer';
      image.src = url.href;
      panels.append(image);
    }
    if (!panels.hasChildNodes()) panels.textContent = 'Add panel text or page image URLs to preview this chapter.';
    dialog.showModal();
  }

  function openDraft(draft) {
    activeId = draft?.id;
    cover = draft?.cover instanceof Blob ? draft.cover : undefined;
    coverUrl = draft?.coverUrl || (typeof draft?.cover === 'string' ? draft.cover : '') || '';
    form.reset();
    chapterList.replaceChildren();
    message.textContent = '';
    deleteButton.hidden = !draft;
    renderCover();
    if (draft) {
      for (const key of ['title', 'genre', 'status', 'summary']) form.elements.namedItem(key).value = draft[key];
      for (const chapter of draft.chapters) addChapter(chapter);
    }
    renderDraftList();
    renderPublishedList();
  }

  function renderPublishedList() {
    const list = get('published-series');
    list.replaceChildren();
    for (const entry of published) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.textContent = 'Edit ' + entry.title;
      button.onclick = () => { if (!busy) openDraft(publishedDraft(entry)); };
      item.append(button);
      list.append(item);
    }
    publishButton.textContent = published.some(entry=>entry.id===activeId) ? 'Publish updates' : 'Publish series';
  }

  function renderDraftList() {
    const list = get('series-drafts');
    list.replaceChildren();
    for (const draft of drafts) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.textContent = draft.title;
      button.setAttribute('aria-pressed', draft.id === activeId);
      button.onclick = () => { if (!busy) openDraft(draft); };
      item.append(button);
      list.append(item);
    }
    if (!drafts.length) {
      const item = document.createElement('li');
      item.textContent = 'No drafts yet.';
      list.append(item);
    }
  }

  async function persist(nextDrafts) {
    busy = true;
    try {
      await accessCreatorDrafts(true, nextDrafts);
      drafts = nextDrafts;
      return true;
    } catch {
      message.textContent = 'Could not save. Browser storage may be unavailable or full.';
      return false;
    } finally { busy = false; }
  }

  coverInput.onchange = () => {
    const file = coverInput.files[0];
    coverInput.value = '';
    if (!file || busy) return;
    if (!creatorImageType(file.name) || file.size > 20 * 1024 * 1024) {
      message.textContent = 'Choose a JPG, PNG, WebP, GIF or AVIF cover under 20 MB.';
      return;
    }
    cover = new Blob([file], { type: creatorImageType(file.name) });
    coverUrl = '';
    renderCover();
    message.textContent = 'Cover added. Save the draft to keep it.';
  };
  removeCover.onclick = () => {
    if (busy) return;
    cover = undefined;
    coverUrl = '';
    renderCover();
  };
  zipInput.onchange = async () => {
    const file = zipInput.files[0];
    zipInput.value = '';
    if (!file || busy) return;
    busy = true;
    message.textContent = 'Extracting chapters…';
    try {
      const chapters = await importCreatorZip(file);
      chapters.forEach(addChapter);
      message.textContent = 'Imported ' + chapters.length + (chapters.length === 1 ? ' chapter. ' : ' chapters. ') + 'Save the draft to keep them.';
    } catch (error) {
      message.textContent = error.message || 'Could not extract the ZIP.';
    } finally { busy = false; }
  };
  get('new-series').onclick = () => {
    if (busy) return;
    openDraft();
    form.elements.namedItem('title').focus();
  };
  get('add-chapter').onclick = () => addChapter().querySelector('input').focus();
  deleteButton.onclick = async () => {
    if (busy) return;
    if (confirm('Delete this saved series draft and its chapters?') &&
        await persist(drafts.filter(draft => draft.id !== activeId))) {
      openDraft();
      message.textContent = 'Draft deleted.';
    }
  };
  function currentDraft() {
    const data = Object.fromEntries(new FormData(form));
    data.title = data.title.trim();
    if (!data.title) {
      message.textContent = 'Enter a series title.';
      form.elements.namedItem('title').focus();
      return;
    }
    return {
      ...data,
      id: activeId || creatorId(),
      cover,
      coverUrl,
      chapters: Array.from(chapterList.children, readChapter)
    };
  }
  function withDraft(draft) {
    return drafts.some(entry=>entry.id===draft.id) ? drafts.map(entry=>entry.id===draft.id ? draft : entry) : [...drafts,draft];
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const draft = currentDraft();
    if (!draft) return;
    const next = withDraft(draft);
    if (await persist(next)) {
      activeId = draft.id;
      deleteButton.hidden = false;
      form.elements.namedItem('title').value = draft.title;
      renderDraftList();
      renderPublishedList();
      message.textContent = 'Draft saved in this browser.';
    }
  };
  publishButton.onclick = async () => {
    if (busy || !form.reportValidity()) return;
    const draft = currentDraft();
    if (!draft) return;
    busy = true;
    const controls = [...form.querySelectorAll('button,input,textarea,select')].filter(control=>!control.disabled);
    controls.forEach(control=>control.disabled=true);
    try {
      const entry = await publishSeriesDraft(draft,message);
      published = [entry,...published.filter(item=>item.id!==entry.id)];
      const index = series.findIndex(item=>item.id===entry.id);
      if (index === -1) series.unshift(publicCatalogEntry(entry));
      else series[index] = publicCatalogEntry(entry);
      await persist(withDraft(publishedDraft(entry)));
      openDraft(publishedDraft(entry));
      message.textContent = 'Published to the public catalog.';
    } catch (error) { message.textContent = error.message; }
    finally {
      busy = false;
      controls.forEach(control=>control.disabled=false);
    }
  };
  const requestedId = globalThis.requestedPublishedSeries;
  globalThis.requestedPublishedSeries = undefined;
  openDraft(requestedId ? undefined : drafts[0]);
  if (requestedId) {
    busy = true;
    publishButton.disabled = true;
    message.textContent = 'Loading the published series…';
  }
  fetchPublishedSeries().then(entries=>{
    published = entries;
    if (requestedId) {
      const entry = published.find(item => item.id === requestedId);
      if (entry) openDraft(publishedDraft(entry));
      else message.textContent = 'This series is no longer published.';
    }
    renderPublishedList();
  }).catch(()=>{
    get('published-series').textContent = 'Could not load published series.';
    if (requestedId) message.textContent = 'Could not open this series. Try again from its series page.';
  }).finally(()=>{
    if (requestedId) {
      busy = false;
      publishButton.disabled = false;
    }
  });
}
