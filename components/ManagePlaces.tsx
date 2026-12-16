"use client";

import { useEffect, useRef, useState } from "react";
import { usePrefs } from "@/lib/client/prefs";
import { useAppRuntime } from "@/lib/client/runtime";
import { editPlaces, PLACE_LIMIT, type ManagedPlaces, type PlaceEdit } from "@/lib/client/managed-places";
import { placeLabel, placeSecondary } from "@/lib/places";
import { formatCoords } from "@/lib/format";
import type { Place } from "@/lib/types";
import { Modal } from "./Modal";
import { PlaceSearch } from "./PlaceDialog";

function Editor({ list, onClose, onSaved }: {
  list: ManagedPlaces;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { prefs, t, saveLocations, reloadLocations } = usePrefs();
  const runtime = useAppRuntime();
  const [draft, setDraft] = useState(list);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const rows = useRef<HTMLOListElement>(null);
  const current = prefs.place;
  const hasCurrent = draft.places.some(item => item.id === current.id);
  const full = draft.places.length >= PLACE_LIMIT;

  function edit(change: PlaceEdit) {
    if (saving || conflict) return;
    const next = editPlaces(draft, change);
    setDraft(next);
    setError("");
    setNotice("");
    if (change.action === "add" && next === draft && !draft.places.some(item => item.id === change.place.id)) {
      setError(t("places.limit", { limit: PLACE_LIMIT }));
      return;
    }
    const id = change.action === "add" ? change.place.id : change.id;
    const index = change.action === "remove"
      ? Math.min(draft.places.findIndex(item => item.id === id), next.places.length - 1)
      : next.places.findIndex(item => item.id === id);
    if (change.action === "remove") {
      setNotice(t("places.removed", { name: draft.places.find(item => item.id === id)?.name ?? "" }));
    } else if (index >= 0) {
      setNotice(t("places.position", { name: next.places[index].name, index: index + 1, total: next.places.length }));
    }
    if (change.action === "add" || change.action === "remove") {
      requestAnimationFrame(() => {
        const row = rows.current?.children.item(index) as HTMLElement | null;
        const target = row ?? rows.current?.closest(".modal-body")?.querySelector<HTMLInputElement>("input");
        target?.focus();
      });
    }
  }

  async function save() {
    if (saving || conflict) return;
    setSaving(true);
    setError("");
    try {
      await saveLocations(draft);
      if (!runtime.signal?.aborted) onSaved();
    } catch {
      if (!runtime.signal?.aborted) {
        setSaving(false);
        setConflict(true);
        setError(t("places.saveError"));
      }
    }
  }

  const add = (place: Place) => edit({ action: "add", place });
  return (
    <Modal open size="lg" title={t("places.manage")} closeLabel={t("common.close")}
      description={t(runtime.locationStore ? "places.hint" : "places.temporary")}
      busy={saving} onClose={onClose}
      footer={
        <div className="managed-foot">
          {error && <p role="alert" className="form-error">{error}</p>}
          <span className="offscreen" role="status">{notice}</span>
          <div className="managed-buttons">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>{t("common.cancel")}</button>
            {conflict ? (
              <button type="button" className="btn btn-primary" onClick={() => { onClose(); reloadLocations(); }}>
                {t("places.reload")}
              </button>
            ) : (
            <button type="button" className="btn btn-primary" onClick={save}
              disabled={saving || draft.places.length > PLACE_LIMIT}>
              {saving ? t("places.saving") : t(runtime.locationStore ? "places.save" : "common.save")}
            </button>
            )}
          </div>
        </div>
      }>
      <fieldset className="managed-editor" disabled={saving || conflict}>
        <PlaceSearch actionLabel={t("places.add")} onSelect={add}>
          {current.id !== "device" && !hasCurrent && !full && (
            <button type="button" className="btn btn-ghost managed-current" onClick={() => add(current)}>
              {t("places.add")} · {placeLabel(current)}
            </button>
          )}
          <div className="managed-heading">
            <h3>{t("places.list")}</h3>
            <span>{draft.places.length} / {PLACE_LIMIT}</span>
          </div>
          {draft.places.length === 0 && <p className="hint">{t("places.empty")}</p>}
          {full && <p className="hint">{t("places.limit", { limit: PLACE_LIMIT })}</p>}
          <ol className="managed-list" ref={rows} aria-label={t("places.list")}>
            {draft.places.map((place, index) => {
              const hidden = draft.hiddenIds.includes(place.id);
              const home = draft.homeId === place.id;
              const name = placeLabel(place);
              const visibility = t(hidden ? "places.show" : "places.hide");
              return (
                <li key={place.id} tabIndex={-1} aria-label={name} className={hidden ? "is-hidden" : ""}>
                  <div className="managed-name">
                    <strong>{place.name}</strong>
                    <small>{placeSecondary(place) || formatCoords(place.lat, place.lon, prefs.locale)}</small>
                  </div>
                  <div className="managed-actions">
                    <button type="button" aria-label={t("places.up") + " " + name} title={t("places.up")}
                      disabled={index === 0} onClick={() => edit({ action: "up", id: place.id })}>↑</button>
                    <button type="button" aria-label={t("places.down") + " " + name} title={t("places.down")}
                      disabled={index === draft.places.length - 1} onClick={() => edit({ action: "down", id: place.id })}>↓</button>
                    <button type="button" aria-label={t("places.default") + " " + name} aria-pressed={home}
                      onClick={() => edit({ action: "home", id: place.id })}>
                      {home && <span aria-hidden="true">✓ </span>}{t("places.default")}
                    </button>
                    <button type="button" aria-label={visibility + " " + name}
                      onClick={() => edit({ action: "visibility", id: place.id })}>{visibility}</button>
                    <button type="button" aria-label={t("places.remove") + " " + name}
                      onClick={() => edit({ action: "remove", id: place.id })}>{t("places.remove")}</button>
                  </div>
                </li>
              );
            })}
          </ol>
        </PlaceSearch>
      </fieldset>
    </Modal>
  );
}

export function SavedPlaces({ onSaved }: { onSaved: () => void }) {
  const { prefs, ready, t, locations, locationsUnavailable, reloadLocations, setPlace } = usePrefs();
  const [open, setOpen] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = strip.current;
    const current = list?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!list || !current) return;
    // Scroll only this row. Bringing a city into view must not move the forecast.
    const reveal = () => {
      const item = current.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (item.left < bounds.left || item.right > bounds.right) {
        list.scrollLeft += (item.left + item.right - bounds.left - bounds.right) / 2;
      }
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(list);
    resize.observe(current);
    return () => resize.disconnect();
  }, [ready, locations, locationsUnavailable, prefs.place.id, prefs.places]);
  if (locationsUnavailable) {
    return <div className="banner banner-warn" role="alert">
      <span>{t("places.loadError")}</span>
      <button type="button" className="link" onClick={reloadLocations}>{t("common.retry")}</button>
    </div>;
  }
  if (!ready || !locations) return null;
  return (
    <div className="saved-places">
      <button type="button" className="btn btn-ghost manage-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t("places.manage")}
      </button>
      {prefs.places.length > 0 && (
        <div ref={strip} className="saved-strip" role="group" aria-label={t("places.list")}>
          {prefs.places.map(place => {
            const home = locations.homeId === place.id;
            const label = placeLabel(place) + (home ? " · " + t("places.default") : "");
            return <button type="button" key={place.id} title={label} aria-label={label}
              aria-pressed={prefs.place.id === place.id} onClick={() => setPlace(place)}>
              {home && <span aria-hidden="true">★ </span>}{place.name}{place.admin1 && ", " + place.admin1}
            </button>;
          })}
        </div>
      )}
      {open && <Editor list={locations} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved(); }} />}
    </div>
  );
}
