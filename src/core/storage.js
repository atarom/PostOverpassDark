import { PUBLIC_SERVERS, DEFAULT_ENDPOINT } from "./servers.js";
const createNode = (tag, properties) => Object.assign(document.createElement(tag), properties);
export const storage = {
  getItem(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  getJSON(key, fallback = null) {
    try {
      const value = storage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch {
      return fallback;
    }
  },
  setJSON(key, value) {
    try {
      const text = JSON.stringify(value);
      return text !== undefined && storage.setItem(key, text);
    } catch {
      return false;
    }
  },
  removeItem(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  }
};
const endpoint = document.getElementById("endpoint");
if (endpoint) {
  const listKey = "postoverpassdark:custom-endpoints";
  const selectedKey = "postoverpassdark:endpoint";
  const readList = () => {
    const saved = storage.getJSON(listKey, []);
    return Array.isArray(saved) ? saved.filter((item) => item && typeof item.name === "string" && typeof item.url === "string" && item.name.trim() && /^https:\/\//i.test(item.url)) : [];
  };
  let servers = readList();
  const normalize = (value) => {
    const raw = value.trim();
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("URL no válida");
    if (/\/api\/?$/i.test(url.pathname)) url.pathname = url.pathname.replace(/\/?$/, "/interpreter");
    return url.href;
  };
  const makeOption = (server, custom = false) => {
    const option = document.createElement("option");
    option.textContent = server.name || server.label;
    option.value = server.url;
    option.dataset.engine = server.engine || "overpass";
    if (custom) option.dataset.custom = "true";
    return option;
  };
  const renderOptions = (selected = endpoint.value) => {
    endpoint.replaceChildren(...PUBLIC_SERVERS.map((server) => makeOption(server)), ...servers.map((server) => makeOption(server, true)));
    endpoint.value = [...endpoint.options].some((option) => option.value === selected) ? selected : DEFAULT_ENDPOINT;
  };
  renderOptions(storage.getItem(selectedKey) || DEFAULT_ENDPOINT);
  const panel = createNode("div", { className: "custom-endpoints" });
  const toggle = createNode("button", { type: "button", className: "custom-endpoints-toggle", textContent: "Gestionar servidores" });
  toggle.setAttribute("aria-expanded", "false");
  const body = createNode("div", { className: "custom-endpoints-body", hidden: true });
  const list = createNode("div", { className: "custom-endpoints-list" });
  const form = createNode("form", { className: "custom-endpoints-form" });
  const nameLabel = createNode("label", { textContent: "Nombre" });
  const name = createNode("input", { type: "text", required: true, maxLength: 80, autocomplete: "off", placeholder: "Mi servidor Overpass" });
  nameLabel.append(name);
  const urlLabel = createNode("label", { textContent: "URL HTTPS" });
  const url = createNode("input", { type: "url", required: true, autocomplete: "off", spellcheck: false, placeholder: "https://servidor.example/api/interpreter" });
  urlLabel.append(url);
  const actions = createNode("div", { className: "custom-endpoints-actions" });
  const save = createNode("button", { type: "submit", textContent: "Añadir servidor" });
  const cancel = createNode("button", { type: "button", textContent: "Cancelar edición", hidden: true });
  actions.append(save, cancel);
  const notice = document.createElement("small");
  notice.setAttribute("role", "status");
  notice.textContent = "Las URL se guardan en este navegador y no se incluyen en enlaces compartidos.";
  form.append(nameLabel, urlLabel, actions, notice);
  body.append(list, form);
  panel.append(toggle, body);
  endpoint.after(panel);
  const style = document.createElement("style");
  style.textContent = `
.custom-endpoints { margin-top: 8px; }
.custom-endpoints-toggle { font: inherit; cursor: pointer; }
.custom-endpoints-body { margin-top: 10px; }
.custom-endpoints-body[hidden] { display: none; }
.custom-endpoints-list { display: grid; gap: 5px; margin-bottom: 10px; max-height: 180px; overflow-y: auto; }
.custom-endpoints-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 6px; padding: 5px 0; border-bottom: 1px solid var(--b); }
.custom-endpoints-row span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.custom-endpoints-row button { width: auto; padding: 6px 8px; font-size: 12px; cursor: pointer; }
.custom-endpoints-form { display: grid; gap: 8px; }
.custom-endpoints-form label { display: grid; gap: 4px; }
.custom-endpoints-form input { box-sizing: border-box; width: 100%; padding: 9px 10px; border: 1px solid var(--b); border-radius: var(--r); background: var(--p2); color: var(--t); font: inherit; }
.custom-endpoints-form input:focus-visible { border-color: var(--a); outline: 2px solid var(--a); outline-offset: 1px; }
.custom-endpoints-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.custom-endpoints-form small { color: var(--m); }
`;
  document.head.append(style);
  let editing = -1;
  const resetForm = () => {
    editing = -1;
    form.reset();
    save.textContent = "Añadir servidor";
    cancel.hidden = true;
    url.setCustomValidity("");
  };
  const storageWarning = "Cambios aplicados solo en esta sesión. No se pudieron guardar los servidores en este navegador.";
  const persist = (selected = endpoint.value) => {
    const previous = endpoint.value;
    const saved = storage.setJSON(listKey, servers);
    renderOptions(selected);
    if (endpoint.value !== previous) endpoint.dispatchEvent(new Event("change", { bubbles: true }));
    renderList();
    return saved;
  };
  const renderList = () => {
    list.replaceChildren();
    for (const [index, server] of servers.entries()) {
      const row = createNode("div", { className: "custom-endpoints-row" });
      const title = createNode("span", { textContent: server.name, title: server.url });
      const edit = createNode("button", { type: "button", textContent: "Editar" });
      edit.addEventListener("click", () => {
        editing = index;
        name.value = server.name;
        url.value = server.url;
        save.textContent = "Guardar cambios";
        cancel.hidden = false;
        name.focus();
      });
      const remove = createNode("button", { type: "button", textContent: "Eliminar" });
      remove.addEventListener("click", () => {
        if (!confirm(`¿Eliminar el servidor «${server.name}»?`)) return;
        const selected = endpoint.value === server.url ? DEFAULT_ENDPOINT : endpoint.value;
        servers.splice(index, 1);
        resetForm();
        notice.textContent = persist(selected) ? "Servidor eliminado." : storageWarning;
      });
      row.append(title, edit, remove);
      list.append(row);
    }
  };
  toggle.addEventListener("click", () => {
    body.hidden = !body.hidden;
    toggle.setAttribute("aria-expanded", String(!body.hidden));
    if (!body.hidden) name.focus();
  });
  cancel.addEventListener("click", resetForm);
  url.addEventListener("input", () => url.setCustomValidity(""));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const label = name.value.trim();
    let value;
    try {
      value = normalize(url.value);
    } catch {
      url.setCustomValidity("Introduce una URL HTTPS válida.");
      url.reportValidity();
      return;
    }
    const duplicate = servers.some((server, index) => server.url === value && index !== editing) || PUBLIC_SERVERS.some((server) => server.url === value);
    if (duplicate) {
      url.setCustomValidity("Este servidor ya está registrado.");
      url.reportValidity();
      return;
    }
    const oldUrl = editing >= 0 ? servers[editing].url : null;
    if (editing >= 0) servers[editing] = { name: label, url: value };
    else servers.push({ name: label, url: value });
    const selected = oldUrl && endpoint.value === oldUrl ? value : endpoint.value;
    resetForm();
    notice.textContent = persist(selected) ? "Servidores guardados localmente. No se incluyen en enlaces compartidos." : storageWarning;
  });
  endpoint.addEventListener("change", () => {
    if (endpoint.selectedOptions.length) storage.setItem(selectedKey, endpoint.value);
    else storage.removeItem(selectedKey);
  });
  renderList();
}
