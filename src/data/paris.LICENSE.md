# Paris quartiers dataset license

`paris.json` in this directory is a derivative database. It contains
information from "Quartiers administratifs" by Ville de Paris, which is made
available under the Open Database License (ODbL) v1.0.

- Source dataset: https://opendata.paris.fr/explore/dataset/quartier_paris/
- License: https://opendatacommons.org/licenses/odbl/1-0/
- Derivative database (machine-readable): `paris.json` in this directory,
  also at https://github.com/dankadr/world-tracker/blob/main/src/data/paris.json

## What was changed

The source boundaries were simplified with a topology-preserving
(shared-arc) Douglas-Peucker simplification (tolerance 2e-5 degrees,
coordinates rounded to 5 decimal places) so neighbouring quartiers keep
identical shared boundaries, and the properties were reduced to
`{id, name, borough}`.

## Terms

This derivative database is offered under the Open Database License
(ODbL) v1.0, as required by its share-alike condition (section 4.4).
Attribution for the source database follows section 4.3, and this file
plus the public `paris.json` provide the license notice and access to the
derivative database required by sections 4.2 and 4.6. The repository's
root MIT license does not apply to `paris.json`.
