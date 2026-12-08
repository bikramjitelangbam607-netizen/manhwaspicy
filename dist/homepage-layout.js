function attachHomepageLayout(editor) {
  const panel = document.createElement('details');
  panel.className = 'layout-editor';
  panel.innerHTML = '<summary>Homepage layout</summary><form><h2>Featured slideshow</h2><p class="notice">Add up to six slides. Each image needs a public HTTPS URL.</p><div class="slide-fields"></div><div class="creator-actions"><button type="button" class="chip">Add slide</button><button class="action">Publish layout</button></div><p role="status"></p></form>';
  editor.insertBefore(panel, editor.querySelector('.creator-layout'));
  const form = panel.querySelector('form');
  const fields = panel.querySelector('.slide-fields');
  const add = form.querySelector('button');
  const publish = form.querySelector('button[type=submit],button.action');
  const status = form.querySelector('[role=status]');
  let publishing = false;
  let loaded = false;
  function updateButtons() {
    add.disabled = !loaded || publishing || fields.children.length >= 6;
    publish.disabled = !loaded || publishing;
    [...fields.children].forEach((field, index) => {
      field.querySelector('legend').textContent = 'Slide ' + (index + 1);
      field.querySelector('.slide-up').disabled = publishing || index === 0;
      field.querySelector('.slide-down').disabled = publishing || index === fields.children.length - 1;
      field.querySelector('.slide-remove').disabled = publishing;
    });
  }
  function addSlide(slide = {}) {
    const field = document.createElement('fieldset');
    field.innerHTML = '<legend></legend><label>Slide image URL <input type="url" required maxlength="2000" placeholder="https://…"></label><label>Linked series <select></select></label><div class="creator-actions"><button type="button" class="chip slide-up">Move up</button><button type="button" class="chip slide-down">Move down</button><button type="button" class="chip slide-remove">Remove</button></div>';
    field.querySelector('input').value = slide.image || '';
    const select = field.querySelector('select');
    for (const entry of series) select.add(new Option(entry.name, entry.id));
    if (slide.series) select.value = slide.series;
    field.querySelector('.slide-up').onclick = () => { fields.insertBefore(field,field.previousElementSibling); updateButtons(); };
    field.querySelector('.slide-down').onclick = () => { fields.insertBefore(field.nextElementSibling,field); updateButtons(); };
    field.querySelector('.slide-remove').onclick = () => { field.remove(); updateButtons(); };
    fields.append(field);
    updateButtons();
  }
  add.onclick = () => { addSlide(); fields.lastElementChild.querySelector('input').focus(); };
  form.onsubmit = async event => {
    event.preventDefault();
    const slides = [...fields.children].map(field => ({
      image: field.querySelector('input').value.trim(),
      series: field.querySelector('select').value
    }));
    publishing = true;
    updateButtons();
    try {
      const result = await creatorRequest('layout', {slides});
      homepageSlides = result.slides;
      status.textContent = slides.length ? 'Slideshow published.' : 'Default featured banner restored.';
    } catch (error) { status.textContent = error.message; }
    finally { publishing = false; updateButtons(); }
  };
  panel.addEventListener('toggle', async () => {
    if (!panel.open || panel.dataset.loaded) return;
    panel.dataset.loaded = 'true';
    publishing = true;
    updateButtons();
    try {
      for (const slide of await fetchHomepageSlides()) addSlide(slide);
      loaded = true;
      status.textContent = '';
    } catch (error) {
      delete panel.dataset.loaded;
      status.textContent = error.message;
      return;
    } finally { publishing = false; updateButtons(); }
  });
}
let homepageSlides = [];
async function fetchHomepageSlides() {
  const response = await fetch('/api/homepage-layout');
  if (!response.ok) throw Error('Could not load the homepage layout.');
  const {slides} = await response.json();
  return slides;
}
function paintHomepageSlides() {
  const hero = app.querySelector('.hero');
  if (!hero || !homepageSlides.length) return;
  const slides = homepageSlides.filter(slide => series.some(entry => entry.id === slide.series));
  if (!slides.length) return;
  hero.classList.add('custom-hero');
  hero.innerHTML = '<div class="hero-content"><span class="eyebrow">Featured series</span><h1></h1><p></p><a class="action">View series</a><div class="hero-controls" aria-label="Slideshow controls"></div></div>';
  const image = document.createElement('img');
  image.className = 'hero-image';
  image.alt = '';
  image.referrerPolicy = 'no-referrer';
  hero.prepend(image);
  const controls = hero.querySelector('.hero-controls');
  const link = hero.querySelector('a');
  let current = 0;
  function display(index) {
    current = (index + slides.length) % slides.length;
    const slide = slides[current];
    const title = series.find(entry => entry.id === slide.series);
    image.src = slide.image;
    hero.querySelector('h1').textContent = title.name;
    hero.querySelector('p').textContent = title.summary;
    link.href = '#series/' + title.id;
    count.textContent = (current + 1) + ' / ' + slides.length;
  }
  const count = document.createElement('span');
  count.setAttribute('aria-live','polite');
  if (slides.length > 1) {
    for (const [label, offset] of [['Previous slide',-1],['Next slide',1]]) {
      const control = document.createElement('button');
      control.type = 'button';
      control.className = 'chip';
      control.textContent = label;
      control.onclick = () => display(current + offset);
      controls.append(control);
    }
    controls.append(count);
  }
  display(0);
}
