#!/bin/sh
# Copies the five Trinity Mission panoramas and four supporting photos from the 2023 Ranch Game folder
# into ./photos. Panoramas are reduced to 8192 px wide (WebGL's common texture limit) so the folder stays
# small; Panora re-encodes them on import anyway. macOS only (uses sips).
set -e
SRC="Ranch Game/Ranch 3DVista copy"
mkdir -p photos/extra
for n in 20 19 21 22 24; do
  sips -s format jpeg -s formatOptions 90 --resampleWidth 8192 "$SRC/$n.JPG" --out "photos/$n.jpg" >/dev/null
done
sips -s format jpeg -s formatOptions 85 -Z 1600 "$SRC/photo_2023-05-04 15.37.40.jpeg" --out "photos/extra/trinity-mission-panel.jpg" >/dev/null
sips -s format jpeg -s formatOptions 85 -Z 1600 "$SRC/photo_2023-05-04 15.37.39.jpeg" --out "photos/extra/donor-plaque.jpg" >/dev/null
sips -s format jpeg -s formatOptions 85 -Z 1600 "$SRC/Screenshot 2023-05-04 at 15.48.34.png" --out "photos/extra/shingles.jpg" >/dev/null
sips -s format jpeg -s formatOptions 85 -Z 1600 "$SRC/Game/Original Walls.png" --out "photos/extra/original-walls.jpg" >/dev/null
ls -la photos photos/extra
