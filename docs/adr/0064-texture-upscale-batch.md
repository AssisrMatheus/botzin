# ADR 0064. Use chaiNNer 0.26.1 for batch texture comparisons

> **Status:** Proposed, 2026-12-02

## Context

The eight-texture trial compared model output, blends, padding, alpha and material maps using chaiNNer graphs.
The owner requested the same options for every texture and billboard. Several inputs share a filename across asset
directories or language editions. [Trial recipes and model licences](../upscaling/upscaling.md)

## Decision

A Rust tool runs the pinned chaiNNer CLI with the trial graphs and local weights. Its manifest identifies each source
by path and digest, lists every expected output, and fingerprints the graphs, weights and executable. The export
retains the source directory and includes the scale and method in each filename. It checks PNGs before reuse and
reports progress every ten minutes. [Command and export layout](../../tooling/index.md#texture-upscale)

## Why

Calling spandrel directly would require recreating the trial’s alpha handling, padding, blends and Sobel node.
The CLI already implements those operations. The original Python trial runner assumes eight flat, uniquely named
inputs and writes results to a scratch folder. A Rust driver can preserve asset identities and resume interrupted
jobs under the repository’s tooling rules. [Trial CLI behaviour](../upscaling/upscaling.md#how-the-command-line-works)

## Consequences

Local comparisons need the pinned engine, its PyTorch dependencies, the eight weight files and disk space for 17
full-size outputs per source. The exports are evaluation artifacts under `work/`. Choosing a model or material map
for a shipped asset requires a separate decision about fidelity and the model licence.
