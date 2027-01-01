/** 16 by 16 line icons in the color of the text around them. */
const PATHS = {
  bold: "M4.5 3h4a2.5 2.5 0 0 1 0 5h-4zM4.5 8h4.8a2.5 2.5 0 0 1 0 5H4.5z",
  italic: "M7 3h5M4 13h5M9.5 3l-3 10",
  strike: "M2.5 8h11M11.5 5C11 3.700 9.700 3 8 3 6 3 4.700 4 4.700 5.400 4.700 6.700 5.600 7.500 8 8M4.500 11c.6 1.300 1.900 2 3.600 2 2.100 0 3.400-1 3.400-2.500 0-1-.4-1.800-1.400-2.500",
  inlineCode: "M5.500 4.500 2 8l3.500 3.500M10.500 4.500 14 8l-3.500 3.500",
  link: "M6.700 9.300a2.600 2.600 0 0 0 3.700 0l2.300-2.300a2.600 2.600 0 0 0-3.700-3.700l-1 1M9.300 6.700a2.600 2.600 0 0 0-3.700 0L3.300 9a2.600 2.600 0 0 0 3.700 3.700l1-1",
  bullets: "M6.500 4H14M6.500 8H14M6.500 12H14M3 4h.01M3 8h.01M3 12h.01",
  numbers: "M7 4h7M7 8h7M7 12h7M2.500 3.200 3.700 2.500V6M2.300 10.300c.2-.6.7-.8 1.200-.8.7 0 1.100.4 1.100 1 0 .8-1.300 1.500-2.300 2.700h2.500",
  tasks: "M2 2.500h4.500V7H2zM2 9.500h4.500V14H2zM9 4.700h5M9 11.700h5M3.100 11.700l.9.9 1.500-1.700",
  image: "M2 3h12v10H2zM2 11l3.500-3.500L8 10l2-2 4 3.700M10.500 5.700h.01",
  table: "M2 3h12v10H2zM2 6.300h12M2 9.700h12M7 3v10",
  code: "M2 3h12v10H2zM6.500 6 4.700 8l1.800 2M9.500 6l1.800 2-1.800 2",
  quote: "M3 3v10M6.500 5H14M6.500 8H14M6.500 11H11",
  divider: "M2 8h12M5 4h6M5 12h6",
  down: "M5 6.500 8 9.500l3-3"
};

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const path = document.createElementNS(namespace, "path");
  const dots = name === "bullets" || name === "image";
  const attributes = { viewBox: "0 0 16 16", width: "16", height: "16", fill: "none", stroke: "currentColor",
    "stroke-width": name === "bold" ? "1.8" : dots ? "1.3" : "1.2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
  Object.entries(attributes).forEach(([key, value]) => svg.setAttribute(key, value));
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
