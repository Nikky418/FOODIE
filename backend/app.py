import os
import threading
import webbrowser
from io import BytesIO
from pathlib import Path

from flask import Flask, abort, jsonify, redirect, send_file, send_from_directory
from flask_cors import CORS
from werkzeug.security import generate_password_hash

from config import Config
from models import Admin, MenuImage, db
from netutil import lan_ip
from routes import account, admin, customer, notifications, public, rider, seller, support

PANELS = {"admin": "admin", "seller": "seller", "rider": "rider", "customer": "customer"}


def create_app(config=None):
    app = Flask(__name__, static_folder=None)
    app.config.from_object(Config)
    if config:
        app.config.update(config)
    CORS(app, resources={r"/api/*": {"origins": "*"}})   # panels are same-origin; CORS only helps if you host them elsewhere
    db.init_app(app)

    for bp in (public.bp, account.bp, customer.bp, customer.storefront, seller.bp, rider.bp, admin.bp):
        app.register_blueprint(bp)

    for role in ("seller", "customer", "rider"):
        app.register_blueprint(notifications.make_blueprint(role))
        app.register_blueprint(support.make_blueprint(role))
    app.register_blueprint(support.admin_bp)

    @app.get("/api/health")
    def health():
        return jsonify({"status": "ok"})

    @app.errorhandler(404)
    def nf(e):
        return jsonify({"error": "Not found"}), 404

    @app.errorhandler(413)
    def too_big(e):
        return jsonify({"error": "Upload too large"}), 413

    @app.errorhandler(500)
    def boom(e):
        return jsonify({"error": "Something went wrong on the server"}), 500

    # ---- serve the four front-ends: /admin/  /seller/  /rider/  /customer/
    front = Path(app.config["FRONTEND_DIR"])

    @app.get("/")
    def home():
        # Public welcome page; existing role-specific panel routes remain unchanged.
        return send_from_directory(front, "index.html")
    @app.get("/welcome.css")
    def welcome_styles():
        return send_from_directory(front, "welcome.css")

    @app.get("/invoice-preview.js")
    def invoice_preview_script():
        return send_from_directory(front, "invoice-preview.js")

    @app.get("/panel-notifications.css")
    def panel_notifications_styles():
        return send_from_directory(front, "panel-notifications.css")

    @app.get("/panel-notifications.js")
    def panel_notifications_script():
        return send_from_directory(front, "panel-notifications.js")

    @app.get("/panel-support.css")
    def panel_support_styles():
        return send_from_directory(front, "panel-support.css")

    @app.get("/panel-support.js")
    def panel_support_script():
        return send_from_directory(front, "panel-support.js")

    # Shared pages/assets used by every panel (theme, location helper, forgot-password page ...)
    shared_files = {"foodie-theme.css", "foodie-shared.js", "foodie-location.js", "forgot-password.html",
                    "forgot-password.js", "brand.css", "logo-mark.svg", "favicon.svg", "panel-orange.css",
                    "foodie-dark.css", "foodie-theme-switch.js",
                    "foodie-theme.dark.css",
                    "brand.dark.css",
                    "welcome.dark.css",
                    "panel-orange.dark.css",
                    "panel-support.dark.css",
                    "panel-notifications.dark.css"}

    @app.get("/forgot-password")
    @app.get("/forgot-password.html")
    def forgot_password_page():
        return send_from_directory(front, "forgot-password.html")

    @app.get("/<name>")
    def shared_asset(name):
        if name in PANELS:                      # "/admin" -> "/admin/"
            return redirect(f"/{name}/")
        if name not in shared_files:
            abort(404)
        return send_from_directory(front, name)

    @app.get("/menu-photos/<int:item_id>/<version>")
    def menu_photo(item_id, version):
        image = MenuImage.query.filter_by(menu_item_id=item_id, version=version).first()
        if image is None:
            abort(404)
        response = send_file(BytesIO(image.data), mimetype=image.content_type,
                             etag=image.version, max_age=86400)
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/<panel>/")
    def panel_index(panel):
        if panel not in PANELS:
            return jsonify({"error": "Not found"}), 404
        # /customer/ is the public storefront: anyone can browse, and is asked to sign in only when ordering.
        entry = {"seller": "seller-account.html", "rider": "login.html", "customer": "home.html"}.get(panel, "index.html")
        return send_from_directory(front / panel, entry)

    @app.get("/<panel>/<path:name>")
    def panel_file(panel, name):
        if panel not in PANELS:
            return jsonify({"error": "Not found"}), 404
        return send_from_directory(front / panel, name)

    with app.app_context():
        db.create_all()
        if not Admin.query.first():
            db.session.add(Admin(name="Admin", email=app.config["ADMIN_EMAIL"],
                                 password_hash=generate_password_hash(app.config["ADMIN_PASSWORD"])))
            db.session.commit()
    return app


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    debug = os.environ.get("FLASK_DEBUG") == "1"
    ip = lan_ip()
    if not debug or os.environ.get("WERKZEUG_RUN_MAIN") == "true":
        print("\n  Foodie is running")
        print(f"  Main website (customer/seller/rider) : http://localhost:{port}/")
        print(f"  Admin panel (separate link)          : http://localhost:{port}/admin/")
        print(f"  Share with seller/rider/customer devices on the same network:")
        print(f"     Seller   : http://{ip}:{port}/seller/seller-registration.html")
        print(f"     Rider    : http://{ip}:{port}/rider/index.html")
        print(f"     Customer : http://{ip}:{port}/customer/\n")
    if os.environ.get("NO_BROWSER") != "1" and not (debug and os.environ.get("WERKZEUG_RUN_MAIN") == "true"):
        threading.Timer(1.2, lambda: webbrowser.open(f"http://localhost:{port}/")).start()
    create_app().run(host="0.0.0.0", port=port, debug=debug)
