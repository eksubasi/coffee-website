"""KAN-102: helpers for tests that inspect the API error format."""


def error_of(response):
    """The "error" object of an error response."""
    return response.json()["error"]


def message_of(response):
    return error_of(response)["message"]


def details_of(response):
    """Field errors and other extra data of the error ({} when there are none)."""
    return error_of(response)["details"] or {}


def comparable(response):
    """The error without its request id, to compare two responses."""
    error = dict(error_of(response))
    error.pop("request_id")
    return error
