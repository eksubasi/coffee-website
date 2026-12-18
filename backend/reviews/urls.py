from django.urls import re_path

from . import views

# KAN-121: every review URL works with and without the trailing slash ("/?$").
#
# The rest of the API (/api/cart, /api/checkout, /api/manage/...) has no
# trailing slash, but these URLs were written with one. A request without the
# slash was then redirected by APPEND_SLASH: in DEBUG a POST crashed with
# RuntimeError (500), and in production the 301 turned the POST into a GET,
# so the comment was silently not saved.
#
# One route per endpoint (not two), so the route names stay the same for
# reverse() and for the security matrix test (accounts/test_security_matrix.py).
# The frontend keeps using the slash form; it still works.

PRODUCT = r"^products/(?P<product_id>[0-9]+)"
COMMENT = r"^manage/comments/(?P<pk>[0-9]+)"

urlpatterns = [
    # Ratings (KAN-56)
    re_path(
        PRODUCT + r"/my-rating/?$",
        views.MyRatingView.as_view(),
        name="product-my-rating",
    ),
    # Comments (KAN-57)
    re_path(
        PRODUCT + r"/comments/?$",
        views.ProductCommentsView.as_view(),
        name="product-comments",
    ),
    re_path(
        PRODUCT + r"/comments/mine/?$",
        views.MyProductCommentsView.as_view(),
        name="product-my-comments",
    ),
    # Product-manager moderation (KAN-57, used by KAN-61)
    re_path(
        r"^manage/comments/?$",
        views.ModerationQueueView.as_view(),
        name="comment-moderation",
    ),
    re_path(
        COMMENT + r"/approve/?$",
        views.ApproveCommentView.as_view(),
        name="comment-approve",
    ),
    re_path(
        COMMENT + r"/reject/?$",
        views.RejectCommentView.as_view(),
        name="comment-reject",
    ),
]