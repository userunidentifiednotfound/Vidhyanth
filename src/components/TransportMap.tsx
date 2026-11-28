import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface RouteStopPoint {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

export interface VehiclePoint {
  label: string;
  latitude: number;
  longitude: number;
}

/**
 * Live route map. OpenStreetMap tiles, stop markers in route order, and the
 * vehicle's last reported position. Prices/tiles need no API key, so nothing is
 * invented when a position has not been reported yet: the caller simply omits
 * the vehicle marker.
 */
export function TransportMap({
  stops,
  vehicle,
  height = 340,
}: {
  stops: RouteStopPoint[];
  vehicle: VehiclePoint | null;
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const fittedKeyRef = useRef("");

  useEffect(() => {
    const node = containerRef.current;
    if (!node || mapRef.current) return;
    const map = L.map(node, { zoomControl: true, scrollWheelZoom: false });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
    }).addTo(map);
    map.setView([20.5937, 78.9629], 5);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      fittedKeyRef.current = "";
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const points: [number, number][] = [];
    stops.forEach((stop, index) => {
      L.circleMarker([stop.latitude, stop.longitude], {
        radius: 7,
        color: "#FF6115",
        weight: 2,
        fillColor: "#FFFFFF",
        fillOpacity: 1,
      })
        .bindTooltip(`${index + 1}. ${stop.name}`, { direction: "top" })
        .addTo(layer);
      points.push([stop.latitude, stop.longitude]);
    });

    if (points.length > 1) {
      L.polyline(points, {
        color: "#FF6115",
        weight: 3,
        opacity: 0.55,
        dashArray: "7 9",
      }).addTo(layer);
    }

    if (vehicle) {
      const icon = L.divIcon({
        className: "bus-marker",
        html: '<span class="bus-marker-dot"></span>',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      L.marker([vehicle.latitude, vehicle.longitude], {
        icon,
        title: vehicle.label,
      })
        .bindTooltip(vehicle.label, { direction: "top", offset: [0, -10] })
        .addTo(layer);
      points.push([vehicle.latitude, vehicle.longitude]);
    }

    const fittedKey = `${stops.map((stop) => stop.id).join(",")}:${vehicle ? "1" : "0"}`;
    if (fittedKey !== fittedKeyRef.current) {
      if (points.length === 1) {
        map.setView(points[0], 15);
      } else if (points.length > 1) {
        map.fitBounds(L.latLngBounds(points).pad(0.2));
      }
      fittedKeyRef.current = fittedKey;
    }
  }, [stops, vehicle]);

  return (
    <div
      ref={containerRef}
      className="transport-map"
      style={{ height }}
      role="region"
      aria-label="Map of the route stops and the vehicle's last reported position"
    />
  );
}
