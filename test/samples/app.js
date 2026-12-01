// Debounced search box
import { fetchResults } from './api.js';

const DEBOUNCE_MS = 250;

export class SearchBox extends HTMLElement {
  #timer = null;

  connectedCallback() {
    this.input = this.querySelector('input');
    this.input.addEventListener('input', () => this.schedule());
  }

  schedule() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.search(this.input.value.trim()), DEBOUNCE_MS);
  }

  async search(query) {
    if (!query) return this.render([]);
    try {
      const results = await fetchResults(query, { limit: 20 });
      this.render(results.filter(r => r.score > 0.5));
    } catch (err) {
      console.error(`search failed: ${err.message}`);
    }
  }

  render(results) {
    const pattern = /^[a-z]+(\d{2,})?$/i;
    this.dataset.count = String(results.length);
    this.list.innerHTML = results.map(r => `<li class="${pattern.test(r.id) ? 'plain' : ''}">${r.title}</li>`).join('');
  }
}

customElements.define('search-box', SearchBox);
