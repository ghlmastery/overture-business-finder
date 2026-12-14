"use client";

import { useEffect, useRef } from "react";
import { Map as MlMap, NavigationControl, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Place } from "@/lib/types";

type Props = {
  places: Place[];
  /** When this changes, the map fits to it. */
  fitBbox: [number, number, number, number] | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onBoundsChange: (bbox: [number, number, number, number]) => void;
};

// The worker file is copied into /public by scripts/copy-maplibre-worker.mjs.
setWorkerUrl("/maplibre-gl-worker.mjs");

// Free, keyless vector basemap.
const STYLE = "https://tiles.openfreemap.org/styles/positron";

export default function PlacesMap({ places, fitBbox, selectedId, onSelect, onBoundsChange }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const ready = useRef<Promise<void> | null>(null);
  const callbacks = useRef({ onSelect, onBoundsChange });
  useEffect(() => {
    callbacks.current = { onSelect, onBoundsChange };
  });

  useEffect(() => {
    const map = new MlMap({
      container: container.current!,
      style: STYLE,
      center: [-79.38, 43.65],
      zoom: 10,
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");

    const reportBounds = () => {
      const b = map.getBounds();
      callbacks.current.onBoundsChange([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    };
    map.on("moveend", reportBounds);

    ready.current = new Promise((resolve) => {
      map.on("load", () => {
        map.addSource("places", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({
          id: "places",
          type: "circle",
          source: "places",
          paint: {
            "circle-radius": ["case", ["boolean", ["feature-state", "selected"], false], 8, 4.5],
            "circle-color": ["case", ["boolean", ["feature-state", "selected"], false], "#dc2626", "#2563eb"],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.2,
          },
        });
        map.on("click", "places", (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (id) callbacks.current.onSelect(String(id));
        });
        map.on("mouseenter", "places", () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", "places", () => (map.getCanvas().style.cursor = ""));
        reportBounds();
        resolve();
      });
    });
    return () => map.remove();
  }, []);

  useEffect(() => {
    ready.current?.then(() => {
      const src = mapRef.current?.getSource("places") as GeoJSONSource | undefined;
      src?.setData({
        type: "FeatureCollection",
        features: places
          .filter((p) => p.lon != null && p.lat != null)
          .map((p) => ({
            type: "Feature",
            id: String(p.overture_id),
            properties: { id: p.overture_id, name: p.name },
            geometry: { type: "Point", coordinates: [Number(p.lon), Number(p.lat)] },
          })),
      });
    });
  }, [places]);

  useEffect(() => {
    if (fitBbox) mapRef.current?.fitBounds(fitBbox, { padding: 30, duration: 600 });
  }, [fitBbox]);

  const prevSelected = useRef<string | null>(null);
  useEffect(() => {
    ready.current?.then(() => {
      const map = mapRef.current!;
      if (prevSelected.current) map.setFeatureState({ source: "places", id: prevSelected.current }, { selected: false });
      prevSelected.current = selectedId;
      if (!selectedId) return;
      map.setFeatureState({ source: "places", id: selectedId }, { selected: true });
      const p = places.find((x) => x.overture_id === selectedId);
      if (p?.lon != null && p.lat != null) {
        map.easeTo({ center: [Number(p.lon), Number(p.lat)], zoom: Math.max(map.getZoom(), 15), duration: 500 });
      }
    });
  }, [selectedId, places]);

  return <div ref={container} className="h-full w-full" />;
}
