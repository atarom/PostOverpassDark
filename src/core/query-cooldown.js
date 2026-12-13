import { loadStylesheet } from "./utils.js";
export const createQueryCooldown = ({ editor, endpoint, map, ol, button, isBusy, getMode = () => "advanced", getCustomBBox = () => null, getPolygon = () => null, getArea = () => "", getTypes = () => "nwr" }) => {
  const duration = 60000;
  let previous = "";
  let expires = 0;
  let timer = 0;
  const indicator = document.createElement("span");
  indicator.className = "pod-cooldown-indicator";
  indicator.hidden = true;
  indicator.setAttribute("aria-hidden", "true");
  indicator.innerHTML = '<svg viewBox="0 0 36 36" focusable="false"><circle class="pod-cooldown-track" cx="18" cy="18" r="15.5"/><circle class="pod-cooldown-arc" cx="18" cy="18" r="15.5" pathLength="100"/></svg><span class="pod-cooldown-seconds"></span>';
  const secondsLabel = indicator.lastElementChild;
  button.append(indicator);
  button.style.setProperty("--pod-cooldown-duration", `${duration}ms`);
  const bounds = () => {
    const custom = getCustomBBox();
    if (custom) return custom;
    const extent = map.getView().calculateExtent(map.getSize() || [1024, 768]);
    const southwest = ol.proj.toLonLat([extent[0], extent[1]]);
    const northeast = ol.proj.toLonLat([extent[2], extent[3]]);
    return [...southwest, ...northeast].map((value) => Number(value.toFixed(7)));
  };
  const signature = (query = editor.getQuery(), server = endpoint.value, mode = getMode(), area = getArea(), types = getTypes()) => mode === "simple" && area ? JSON.stringify([query, server, mode, types, area.trim().replace(/\s+/g, " ").toLocaleLowerCase()]) : JSON.stringify([query, server, mode, mode === "simple" ? types : "", Boolean(getCustomBBox()), getPolygon(), ...bounds()]);
  const locked = () => Date.now() < expires && previous === signature();
  const sync = () => {
    clearTimeout(timer);
    const now = Date.now();
    const remaining = locked() ? Math.max(0, expires - now) : 0;
    const cooling = remaining > 0;
    const wasCooling = !indicator.hidden;
    const busy = isBusy();
    button.disabled = busy || cooling;
    if (cooling && !wasCooling) button.style.setProperty("--pod-cooldown-delay", `${remaining - duration}ms`);
    button.classList.toggle("pod-run-cooldown", cooling);
    button.classList.toggle("pod-cooldown-ending", cooling && remaining <= 10000);
    if (cooling || busy) button.classList.remove("pod-cooldown-ready");
    else if (wasCooling && now >= expires) button.classList.add("pod-cooldown-ready");
    indicator.hidden = !cooling;
    if (cooling) {
      const seconds = Math.ceil(remaining / 1000);
      secondsLabel.textContent = String(seconds);
      button.style.setProperty("--pod-cooldown-offset", String(-100 * (1 - remaining / duration)));
      button.title = `Repetir en ${seconds} s`;
      timer = setTimeout(sync, remaining % 1000 || 1000);
    } else {
      button.style.removeProperty("--pod-cooldown-offset");
      button.style.removeProperty("--pod-cooldown-delay");
      button.title = "Ejecutar";
    }
    button.setAttribute("aria-label", button.title);
  };
  const start = (query, server, mode, area, types) => {
    previous = signature(query, server, mode, area, types);
    expires = Date.now() + duration;
    sync();
  };
  const rebaseAfterFit = (query, server, eligible, mode = getMode(), area = getArea(), types = getTypes()) => {
    if (!eligible || mode === "simple" && area || getCustomBBox() || !map.getView().getAnimating()) return;
    const target = map.getTargetElement();
    let interacted = false;
    let finished = false;
    const mark = () => { interacted = true; };
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(fallback);
      map.un("moveend", finish);
      target.removeEventListener("pointerdown", mark);
      target.removeEventListener("wheel", mark);
      if (!interacted && !getCustomBBox() && Date.now() < expires && editor.getQuery() === query && endpoint.value === server && getMode() === mode && (mode !== "simple" || getArea() === area && getTypes() === types)) {
        previous = signature(query, server, mode, area, types);
        sync();
      }
    };
    map.once("moveend", finish);
    const fallback = setTimeout(finish, 500);
  };
  map.on("moveend", sync);
  map.on("change:size", sync);
  loadStylesheet(new URL("../ui/query-cooldown.css", import.meta.url).href);
  return { sync, locked, start, rebaseAfterFit };
};
