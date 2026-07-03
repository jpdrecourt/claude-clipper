"""Generate Claude Clipper toolbar icons: white download-arrow on clay."""
from PIL import Image, ImageDraw
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "extension", "icons")
os.makedirs(OUT, exist_ok=True)

CLAY = (217, 119, 87, 255)  # Anthropic clay
S = 512

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([8, 8, S - 8, S - 8], radius=100, fill=CLAY)

# down-arrow: shaft + head
d.rectangle([206, 104, 306, 268], fill="white")
d.polygon([(126, 252), (386, 252), (256, 396)], fill="white")
# tray line
d.rounded_rectangle([112, 428, 400, 470], radius=21, fill="white")

for size in (16, 32, 48, 128):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, f"icon{size}.png"))
    print(f"icon{size}.png")
