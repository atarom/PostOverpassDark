import { $ } from "../core/utils.js";
import { encodeShareDetailed, encodeShareContext, decodeShare, createShareComparison } from "./share.js";
export const createShareDialog = ({ getState, resolveQuery }) => {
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
  const shareStatus = (value, error = false) => {
    shareMessage.textContent = value;
    shareMessage.classList.toggle("err", error);
  };
  const setLinkStatus = (url) => shareStatus(`${url.length} caracteres${url.length > 4000 ? " · Enlace largo: algunas aplicaciones pueden recortarlo" : ""}`);
  const fmt = (value) => value.toLocaleString("es-ES");
  const shareCandidates = new Map();
  let shareManual = null;
  const selectShareMethod = (name, manual = false) => {
    const candidate = shareCandidates.get(name);
    if (!candidate) return;
    if (manual) shareManual = name;
    const url = new URL(".", location.href);
    url.hash = `s=${candidate.encoded}`;
    shareUrl.value = url.href;
    shareCopy.disabled = false;
    shareInfo.Method.textContent = `${name} + Base64URL (${candidate.encoded[0]})`;
    shareInfo.Compressed.previousElementSibling.textContent = "Enlace seleccionado";
    shareInfo.Compressed.textContent = `${fmt(candidate.encoded.length)} caracteres (${fmt(candidate.compressedBytes)} bytes comprimidos)`;
    shareInfo.Reason.textContent = shareManual ? `Método seleccionado manualmente: ${name}.` : `Selección automática: ${name} genera el enlace más corto de los métodos calculados.`;
    setLinkStatus(url.href);
    comparison.setSelected(name, Boolean(shareManual));
  };
  const registerShareCandidates = (candidates) => {
    for (const candidate of candidates) shareCandidates.set(candidate.name, candidate);
    const best = [...shareCandidates.values()].sort((a, b) => a.encoded.length - b.encoded.length)[0];
    if (best) selectShareMethod(shareManual || best.name);
  };
  const refreshShare = async () => {
    const revision = ++shareRevision;
    stopShareArea();
    stopMaximum();
    comparison.reset();
    shareCandidates.clear();
    shareManual = null;
    shareCopy.disabled = true;
    shareUrl.value = "";
    shareStatus("Preparando enlace…");
    try {
      const activeArea = new AbortController();
      shareAreaController = activeArea;
      const resolved = resolveQuery(activeArea.signal);
      const namedQuery = resolved ? await resolved : undefined;
      if (revision !== shareRevision || !shareDialog.open) return;
      if (shareAreaController === activeArea) shareAreaController = null;
      const state = getState(namedQuery, shareAuto.checked);
      const { encoded, info } = await encodeShareDetailed(state);
      if (revision !== shareRevision || !shareDialog.open) return;
      const decoded = await decodeShare(encoded);
      if (revision !== shareRevision || !shareDialog.open) return;
      const url = new URL(".", location.href);
      url.hash = `s=${encoded}`;
      shareUrl.value = url.href;
      shareCopy.disabled = false;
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
      if (revision === shareRevision) { shareStatus(error.message || String(error), true); comparison.setFailure(); }
    }
  };
  const runMaximum = async (revision, state) => {
    if (!shareUrl.value) return;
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
    if (!shareUrl.value) return;
    try {
      await navigator.clipboard.writeText(shareUrl.value);
      shareStatus("Enlace copiado al portapapeles");
    } catch {
      shareUrl.focus();
      shareUrl.select();
      shareStatus("Copia el enlace seleccionado manualmente");
    }
  };
};
