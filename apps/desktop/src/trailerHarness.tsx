import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FloatingTrailer } from "./Trailer";
import type { TrailerRecord } from "./cinematic";
import "../../../packages/ui/style.css";
import "./style.css";
import "./discovery.css";

const valid: TrailerRecord = {
  Name: "Official trailer",
  Key: "abcDEF12345",
  Site: "YouTube",
};
const invalid: TrailerRecord = {
  Name: "Unsupported trailer",
  Key: "../bad",
  Site: "YouTube",
};
const trailers = [valid, { Name: "Teaser", Key: "zyxWVU98765", Site: "YouTube" }];

function Harness() {
  const [trailer, setTrailer] = useState<TrailerRecord>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = (next: TrailerRecord) => setTrailer(next);
  const close = () => {
    setTrailer(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <section>
      <h1>Trailer harness</h1>
      <button
        id="open"
        ref={trigger}
        onClick={() => open(valid)}
      >
        Open trailer
      </button>
      <button id="open-fallback" onClick={() => open(invalid)}>
        Open fallback trailer
      </button>
      {trailer ? (
        <FloatingTrailer
          trailer={trailer}
          trailers={trailer === valid ? trailers : [trailer]}
          title="Test feature"
          onSelect={setTrailer}
          onClose={close}
        />
      ) : null}
    </section>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
