"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePrefs } from "@/lib/client/prefs";
import { useAppRuntime } from "@/lib/client/runtime";
import { placeSecondary } from "@/lib/places";
import type { Place } from "@/lib/types";
import { formatCoords } from "@/lib/format";
import { Modal } from "./Modal";

interface PlaceDialogProps {
  open: boolean;
  onClose: () => void;
  onSelect: (place: Place) => void;
}

interface GeoPlace extends Place {
  population?: number;
}

export function PlaceSearch({ onSelect, children, actionLabel }: {
  onSelect: (place: Place) => void;
  children: ReactNode;
  actionLabel?: string;
}) {
  const runtime = useAppRuntime();
  const { prefs, t } = usePrefs();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeoPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [touched, setTouched] = useState(false);
  const locationController = useRef<AbortController | null>(null);

  useEffect(() => () => locationController.current?.abort(), []);

  function cancelLocation() {
    locationController.current?.abort();
    locationController.current = null;
    setLocating(false);
  }

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const signal = runtime.signal
      ? AbortSignal.any([controller.signal, runtime.signal]) : controller.signal;
    setSearching(true);
    setError(null);
    const timer = window.setTimeout(async () => {
      try {
        const places = await runtime.services.places(trimmed, prefs.locale, signal);
        if (!signal.aborted) {
          setResults(places);
          setTouched(true);
        }
      } catch {
        if (!signal.aborted) {
          setResults([]);
          setError(t("place.searchError"));
        }
      } finally {
        if (!signal.aborted) setSearching(false);
      }
    }, 340);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, prefs.locale, t, runtime]);

  const locate = () => {
    if (!navigator.geolocation) {
      setError(t("error.geoUnsupported"));
      return;
    }
    if (runtime.signal?.aborted) return;
    cancelLocation();
    const controller = new AbortController();
    locationController.current = controller;
    const signal = runtime.signal
      ? AbortSignal.any([controller.signal, runtime.signal]) : controller.signal;
    setLocating(true);
    setError(null);
    // getCurrentPosition has no cancellation API. Ignore callbacks after close/disposal.
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        if (signal.aborted) return;
        const lat = Math.round(position.coords.latitude * 100) / 100;
        const lon = Math.round(position.coords.longitude * 100) / 100;
        let place: Place = {
          id: `geo:${lat},${lon}`, name: t("place.myLocation"), lat, lon,
        };
        try {
          const result = await runtime.services.reverse(lat, lon, prefs.locale, signal);
          if (result) place = { ...result, id: `geo:${lat},${lon}`, lat, lon };
        } catch { /* Coordinates remain enough to request the forecast. */ }
        if (signal.aborted) return;
        setLocating(false);
        select(place);
      },
      (geoError) => {
        if (signal.aborted) return;
        setLocating(false);
        setError(geoError.code === geoError.PERMISSION_DENIED
          ? t("error.geoDenied") : t("error.geoUnavailable"));
      },
      { timeout: 12_000, maximumAge: 300_000, enableHighAccuracy: false },
    );
  };

  function select(place: Place) {
    cancelLocation();
    setQuery("");
    setResults([]);
    setError(null);
    setTouched(false);
    onSelect(place);
  }

  return (
    <>
      <div className="place-search">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="search-icon">
          <circle cx="11" cy="11" r="7" />
          <path d="m16.5 16.5 4 4" />
        </svg>
        <input
          type="search"
          value={query}
          placeholder={t("place.search")}
          aria-label={t("place.search")}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && results.length === 1) {
              event.preventDefault();
              select(results[0]);
            }
          }}
          onChange={(event) => {
            cancelLocation();
            setResults([]);
            setTouched(false);
            setError(null);
            setQuery(event.target.value);
          }}
        />
        {query ? (
          <button
            type="button"
            className="clear-btn"
            onClick={() => { setQuery(""); setError(null); }}
            aria-label={t("common.cancel")}
          >
            ×
          </button>
        ) : null}
      </div>

      <button type="button" className="locate-btn" onClick={locate} disabled={locating}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          <circle cx="12" cy="12" r="8" />
        </svg>
        {locating ? t("place.locating") : t("place.useLocation")}
      </button>

      {error ? <p className="form-error" role="alert">{error}</p> : null}

      {query.trim().length < 2 ? children : (
        <div className="place-section">
          <h4 role="status">
            {searching ? t("place.searching") : t("place.results")}
            {!searching && touched && results.length > 0 ? ` · ${results.length}` : ""}
          </h4>
          {searching && results.length === 0 ? (
            <div className="place-skeleton" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          ) : null}
          {!searching && touched && results.length === 0 && !error ? (
            <p className="hint" role="status">{t("place.empty")}</p>
          ) : null}
          <ul className="place-list">
            {results.map((place) => (
              <li key={place.id}>
                <button type="button" onClick={() => select(place)}>
                  <span className="place-main">
                    <strong>{place.name}</strong>
                    <small>{placeSecondary(place)}</small>
                  </span>
                  {actionLabel && <strong className="place-add">{actionLabel}</strong>}
                  <span className="place-coords">
                    {formatCoords(place.lat, place.lon, prefs.locale)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {runtime.embedded && <p className="hint">City data from <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></p>}
    </>
  );
}

export function PlaceDialog({ open, onClose, onSelect }: PlaceDialogProps) {
  const runtime = useAppRuntime();
  const { prefs, t } = usePrefs();
  return (
    <Modal open={open} onClose={onClose} title={t("place.title")} closeLabel={t("common.close")}>
      <PlaceSearch onSelect={onSelect}>
        {prefs.places.length > 0 ? (
          <div className="place-section">
            <h4>{t(runtime.locationStore === undefined ? "place.recent" : "places.list")}</h4>
            <ul className="place-list">
              {prefs.places.map((place) => (
                <li key={place.id}>
                  <button type="button" onClick={() => onSelect(place)}>
                    <span className="place-main">
                      <strong>{place.name}</strong>
                      <small>{placeSecondary(place)}</small>
                    </span>
                    <span className="place-coords">
                      {formatCoords(place.lat, place.lon, prefs.locale)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </PlaceSearch>
    </Modal>
  );
}
