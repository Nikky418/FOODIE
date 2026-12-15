from io import BytesIO
from uuid import uuid4

from PIL import Image

from models import MenuImage, db

MAX_IMAGE_BYTES = 5 * 1024 * 1024
IMAGE_TYPES = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


class DishImageError(ValueError):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def read_dish_image(file):
    if not file or not file.filename:
        raise DishImageError("Choose a JPG, PNG or WebP photo")

    data = file.read(MAX_IMAGE_BYTES + 1)
    if not data:
        raise DishImageError("The selected photo is empty")
    if len(data) > MAX_IMAGE_BYTES:
        raise DishImageError("Photo must be 5 MB or smaller", 413)

    try:
        with Image.open(BytesIO(data)) as image:
            content_type = IMAGE_TYPES.get(image.format)
            if not content_type:
                raise DishImageError("Only JPG, PNG and WebP photos are supported", 415)
            if image.width * image.height > 25_000_000:
                raise DishImageError("Photo dimensions exceed 25 megapixels")
            if getattr(image, "is_animated", False):
                raise DishImageError("Choose a still photo")
            image.load()
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise DishImageError("The photo could not be read. Choose a valid JPG, PNG or WebP file.") from exc

    return data, content_type


def store_dish_image(item, photo):
    data, content_type = photo
    image = db.session.get(MenuImage, item.id)
    if image is None:
        image = MenuImage(menu_item_id=item.id)
        db.session.add(image)
    image.version = uuid4().hex
    image.content_type = content_type
    image.data = data
    item.image_url = f"/menu-photos/{item.id}/{image.version}"
    item.image_public_id = None
