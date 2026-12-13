import { $ } from "../core/utils.js";
import { encodeShareDetailed, encodeShareContext, decodeShare, createShareComparison } from "./share.js";
const MAX_LINK_LENGTH = 2 * 1024 * 1024;
export const createShareDialog = ({ getState, resolveQuery, notify }) => {
  const [shareDialog, shareAuto, shareUrl, shareCopy, shareMaxResult, shareMessage] = "shareDialog shareAuto shareUrl shareCopy shareMaxResult shareMessage".split(" ").map($);
  const comparison = createShareComparison((name) => selectShareMethod(name, true));
  const shareInfo = Object.fromEntries(["Endpoint", "Center", "Zoom", "Mode", "Heat", "Auto", "Query", "Method", "Bytes", "Direct", "Compressed", "Reason"].map((name) => [name, $("shareInfo" + name)]));
  let shareRevision = 0;
  let maximumController = null;
  let shareAreaController = null;
  const stopShareArea = () => { shareAreaController?.abort(); shareAreaController = null; };
  const stopMaximum = () => {
    maximumController?.abort();
    maximumController = null;
    comparison.stopContext();
  };
  const shareStatus = (value, error = false, report = false) => {
    shareMessage.textContent = value;
    shareMessage.classList.toggle("err", error);
    if (error || report) notify(value, error);
  };
  const setLinkStatus = (url) => shareStatus(`${url.length} caracteres${url.length > 4000 ? " · Enlace largo: algunas aplicaciones pueden recortarlo" : ""}`);
  const fmt = (value) => value.toLocaleString("es-ES");
  const shareCandidates = new Map();
  let shareManual = null;
  let selectedLink = "";
  const clearLink = () => {
    selectedLink = "";
    shareUrl.value = "";
    shareCopy.disabled = true;
  };
  const setLink = (encoded) => {
    clearLink();
    const link = `${new URL(".", location.href).href}#s=${encoded}`;
    if (link.length > MAX_LINK_LENGTH) {
      shareStatus(`${fmt(link.length)} caracteres · Supera el límite de URL de 2 MiB. Elige un método más compacto.`, true);
      return;
    }
    try {
      if (new URL(link).href !== link) throw Error();
      shareUrl.value = link;
      if (shareUrl.value !== link) throw Error();
    } catch {
      clearLink();
      shareStatus(`${fmt(link.length)} caracteres · El navegador no admite el enlace completo. Elige un método más compacto.`, true);
      return;
    }
    selectedLink = link;
    shareCopy.disabled = false;
    setLinkStatus(link);
  };
  const selectShareMethod = (name, manual = false) => {
    const candidate = shareCandidates.get(name);
    if (!candidate) return;
    if (manual) shareManual = name;
    setLink(candidate.encoded);
    shareInfo.Method.textContent = `${name} + Base64URL (${candidate.encoded[0]})`;
    shareInfo.Compressed.previousElementSibling.textContent = "Enlace seleccionado";
    shareInfo.Compressed.textContent = `${fmt(candidate.encoded.length)} caracteres (${fmt(candidate.compressedBytes)} bytes comprimidos)`;
    shareInfo.Reason.textContent = shareManual ? `Método seleccionado manualmente: ${name}.` : `Selección automática: ${name} genera el enlace más corto de los métodos calculados.`;
    comparison.setSelected(name, Boolean(shareManual));
  };
  const registerShareCandidates = (candidates) => {
    for (const candidate of candidates) shareCandidates.set(candidate.name, candidate);
    const best = [...shareCandidates.values()].sort((a, b) => a.encoded.length - b.encoded.length)[0];
    if (best) selectShareMethod(shareManual || best.name);
  };
  const refreshShare = async () => {
    const revision = ++shareRevision;
    const isCurrent = () => revision === shareRevision && shareDialog.open;
    stopShareArea();
    stopMaximum();
    comparison.reset();
    shareCandidates.clear();
    shareManual = null;
    clearLink();
    shareStatus("Preparando enlace…");
    try {
      const activeArea = new AbortController();
      shareAreaController = activeArea;
      const resolved = resolveQuery(activeArea.signal);
      const namedQuery = resolved ? await resolved : undefined;
      if (!isCurrent()) return;
      if (shareAreaController === activeArea) shareAreaController = null;
      const state = getState(namedQuery, shareAuto.checked);
      const { encoded, info } = await encodeShareDetailed(state);
      if (!isCurrent()) return;
      const decoded = await decodeShare(encoded);
      if (!isCurrent()) return;
      shareInfo.Endpoint.textContent = decoded.endpoint;
      shareInfo.Center.textContent = `${decoded.latitude.toFixed(6)}, ${decoded.longitude.toFixed(6)} (lat, lon)`;
      shareInfo.Zoom.textContent = String(decoded.zoom);
      shareInfo.Mode.textContent = decoded.heatMode ? "Mapa de calor" : "Normal";
      const paletteNames = { default: "Azul → rojo", warm: "Cálida", cool: "Fría", fire: "Fuego" };
      shareInfo.Heat.textContent = `Intensidad ${decoded.heat.intensity} · Radio ${decoded.heat.radius} · Opacidad ${decoded.heat.opacity} · Peso ${decoded.heat.weight} · Paleta ${paletteNames[decoded.heat.palette]}`;
      shareInfo.Auto.textContent = decoded.autoRun ? "Sí" : "No";
      shareInfo.Query.textContent = decoded.query;
      shareInfo.Bytes.textContent = `${fmt(info.rawBytes)} bytes`;
      shareInfo.Direct.textContent = `${fmt(info.directChars)} caracteres`;
      comparison.setNative(info);
      registerShareCandidates(info.candidates);
      void runMaximum(revision, state);
    } catch (error) {
      if (revision === shareRevision) { clearLink(); shareStatus(error.message || String(error), true); comparison.setFailure(); }
    }
  };
  const runMaximum = async (revision, state) => {
    if (!shareCandidates.size) return;
    stopMaximum();
    const controller = new AbortController();
    maximumController = controller;
    const isCurrent = () => revision === shareRevision && shareDialog.open && !controller.signal.aborted;
    shareMaxResult.textContent = "Calculando POD-Context…";
    comparison.startContext();
    try {
      const start = performance.now();
      const candidates = await encodeShareContext(state, controller.signal);
      if (!isCurrent()) return;
      comparison.setResults("POD-Context", candidates);
      registerShareCandidates(candidates);
      const elapsed = ((performance.now() - start) / 1000).toFixed(1);
      shareMaxResult.textContent = `POD-Context: ${fmt(candidates[0].encoded.length)} car. (${elapsed} s)`;
    } catch (error) {
      if (!isCurrent()) return;
      comparison.setFailure("POD-Context");
      shareMaxResult.textContent = `POD-Context no disponible: ${error.message || error}`;
    }
    if (maximumController === controller) maximumController = null;
  };
  $("shareBtn").onclick = () => {
    $("shareDetails").open = false;
    shareAuto.checked = true;
    shareDialog.showModal();
    refreshShare();
  };
  shareAuto.onchange = refreshShare;
  $("shareClose").onclick = () => shareDialog.close();
  shareDialog.addEventListener("close", () => { shareRevision++; stopShareArea(); stopMaximum(); });
  shareUrl.onclick = () => shareUrl.select();
  shareCopy.onclick = async () => {
    if (shareCopy.disabled || !selectedLink) return;
    if (shareUrl.value !== selectedLink) {
      clearLink();
      shareStatus("Enlace incompleto. Selecciona de nuevo un método de compresión.", true);
      return;
    }
    const link = selectedLink;
    const revision = shareRevision;
    try {
      await navigator.clipboard.writeText(link);
      if (revision === shareRevision && selectedLink === link) shareStatus("Enlace copiado al portapapeles", false, true);
    } catch {
      if (revision !== shareRevision || selectedLink !== link) return;
      shareUrl.focus();
      shareUrl.select();
      shareStatus("Copia el enlace seleccionado manualmente", true);
    }
  };
};
