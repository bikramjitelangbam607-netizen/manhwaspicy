async function fetchPublishedSeries() {
  const response = await fetch('/api/catalog');
  if (!response.ok) throw Error('Could not load the public catalog.');
  return (await response.json()).series;
}

async function showSeriesDelete(entry, controls) {
  try {
    if (!(await creatorRequest('session')).signedIn || !controls.isConnected) return;
  } catch { return; }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip delete-series';
  button.textContent = 'Delete series';
  const status = document.createElement('p');
  status.setAttribute('role','status');
  button.onclick = async () => {
    if (!confirm('Remove this series and its episodes from the public catalog?')) return;
    button.disabled = true;
    try {
      await creatorRequest('delete-series',{id:entry.id});
      const index = series.findIndex(item=>item.id===entry.id);
      if (index !== -1) series.splice(index,1);
      if (location.hash === '#series/' + entry.id) location.hash = 'catalog';
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  };
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'chip';
  edit.textContent = 'Edit series';
  edit.onclick = () => {
    globalThis.requestedPublishedSeries = entry.id;
    location.hash = 'creator';
  };
  controls.prepend(edit);
  controls.append(button,status);
}

async function uploadSeriesImage(blob) {
  const id = crypto.randomUUID();
  const partSize = 240 * 1024;
  const total = Math.ceil(blob.size / partSize);
  let url;
  for (let part = 0; part < total; part++) {
    const buffer = new Uint8Array(await blob.slice(part * partSize, (part + 1) * partSize).arrayBuffer());
    let binary = '';
    for (let start = 0; start < buffer.length; start += 8192) binary += String.fromCharCode(...buffer.subarray(start,start+8192));
    ({url} = await creatorRequest('media',{id,part,total,format:blob.type,chunk:btoa(binary)}));
  }
  return url;
}

async function publishSeriesDraft(draft, status) {
  if (!draft.title || !draft.chapters.length || draft.chapters.some(chapter => !chapter.title || (!chapter.text && !chapter.images && !chapter.pages?.length))) {
    throw Error('Enter a series title and give each episode a title and at least one page or text panel.');
  }
  const document = {id:draft.id,title:draft.title,genre:draft.genre,status:draft.status,summary:draft.summary,
    cover:draft.coverUrl || '',chapters:[]};
  if (draft.cover) {
    status.textContent = 'Uploading the series cover…';
    document.cover = await uploadSeriesImage(draft.cover);
  }
  for (const [index, chapter] of draft.chapters.entries()) {
    status.textContent = 'Preparing episode ' + (index + 1) + ' of ' + draft.chapters.length + '…';
    const images = [];
    for (const page of chapter.pages || []) images.push(await uploadSeriesImage(page));
    images.push(...chapter.images.split(/\r?\n/).map(line=>line.trim()).filter(Boolean));
    document.chapters.push({title:chapter.title,text:chapter.text,images});
  }
  return (await creatorRequest('catalog',document)).series;
}

function publishedDraft({cover, chapters, ...entry}) {
  return {...entry,coverUrl:cover,chapters:chapters.map(chapter=>({...chapter,images:chapter.images.join('\n'),pages:[]}))};
}

const escapeCatalogHtml = value => String(value).replace(/[&<>"']/g, character=>({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[character]));
function publicCatalogEntry(entry) {
  return {id:entry.id,name:escapeCatalogHtml(entry.title),genre:escapeCatalogHtml(entry.genre),status:entry.status,
    summary:escapeCatalogHtml(entry.summary),colors:['#ffe1b1','#a65878','#59436f'],coverUrl:entry.cover,
    chapters:entry.chapters.map(chapter=>[escapeCatalogHtml(chapter.title),...chapter.text.split(/\n\s*\n/).filter(Boolean).map(escapeCatalogHtml)]),
    episodeImages:entry.chapters.map(chapter=>chapter.images)};
}
