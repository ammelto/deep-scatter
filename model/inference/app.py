"""Gradio Space: the strewn-field inference engine, served as a tiny HTTP API.

One function — site name in, predicted heatmap out — exposed at the ``/predict``
API endpoint so the Deep Scatter service can call it with ``gradio_client`` (the service
never imports torch; inference lives here instead). The same UI doubles as a manual
smoke test: type a site, see its field cells and recovery verdict.

Run locally with ``python app.py``; on Hugging Face the Space runtime launches it.
"""

from __future__ import annotations

import gradio as gr
from predictor import predict_site

# Each example is (name, mass_g, lat, lng). Known observed falls only need the name; the
# mass/lat/lng matter for 'Found' meteorites with no parquet cone, which the engine
# predicts from a synthesized wide cone (e.g. the historical 'Lushton' find).
_EXAMPLES = [
    ["Sikhote-Alin", 0, 0, 0],
    ["Allende", 0, 0, 0],
    ["Jilin", 0, 0, 0],
    ["Lushton", 1500, 40.6, -97.5],
]

demo = gr.Interface(
    fn=predict_site,
    inputs=[
        gr.Textbox(label="Site name", value="Sikhote-Alin"),
        gr.Number(label="Total mass (g) — for 'Found' sites with no parquet cone", value=0),
        gr.Number(label="Latitude (°) — pose for a synthesized cone", value=0),
        gr.Number(label="Longitude (°) — pose for a synthesized cone", value=0),
    ],
    outputs=gr.JSON(label="Predicted strewn-field heatmap"),
    examples=_EXAMPLES,
    cache_examples=False,
    title="Strewn-field inference engine",
    description=(
        "Amortised cone → field predictor. Enter a meteorite/site name; known observed "
        "falls use their parquet cone, while a 'Found' site with a mass is predicted from "
        "a synthesized wide cone. Returns the geolocated probability field as ENU-metre "
        "cells, with the recovery verdict. Programmatic clients call /predict_site."
    ),
    flagging_mode="never",
)

if __name__ == "__main__":
    demo.launch()
