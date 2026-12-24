import unittest
from unittest.mock import patch, MagicMock
import bot


class Tests(unittest.TestCase):
    @patch("bot.api")
    def test_delivery(self, api):
        for result, expected in [
            ((200, {"ok": True}), ("sent", None)),
            ((429, {"parameters": {"retry_after": 87}}), ("retry", 87)),
            ((403, {}), ("failed", None)), ((503, {}), ("unknown", None))]:
            api.return_value = result
            self.assertEqual(bot.send(1, "test"), expected)
        api.side_effect = TimeoutError
        self.assertEqual(bot.send(1, "test"), ("unknown", None))

    @patch("bot.api", return_value=(200, {"ok": True}))
    def test_buttons(self, api):
        bot.send(5, "ok", command=True)
        self.assertEqual(api.call_args.kwargs["reply_markup"], bot.MENU)
        bot.send(5, "notice")
        self.assertNotIn("reply_markup", api.call_args.kwargs)

    def test_command(self):
        db = MagicMock()
        db.execute.return_value.rowcount = 1
        db.execute.return_value.fetchone.return_value = ("ok",)
        for text in ["/start", "/stop", "/start " + "a"*32]:
            update = {"update_id": 25, "message": {"chat": {"id": 3, "type": "private"}, "text": text}}
            self.assertEqual(bot.accept(db, 2, 25, update), (26, (3, "ok")))
            db.reset_mock()
            self.assertEqual(bot.accept(db, 2, 26, update), (26, None))
            db.execute.assert_not_called()
            update["message"]["chat"]["type"] = "group"
            self.assertEqual(bot.accept(db, 2, 25, update), (26, None))
            self.assertEqual(db.execute.call_count, 1)

    def test_post_photo(self):
        db = MagicMock()
        db.execute.return_value.rowcount = 1
        db.execute.return_value.fetchone.return_value = ({"action":"menu"},)
        msg = {"chat":{"type":"private","id":13},"from":{"id":13},"photo":[{"file_id":"f"}]}
        update = {"update_id":25,"message":msg}
        self.assertEqual(bot.accept(db,2,25,update), (26,(13,{"action":"menu"})))
        self.assertIn("post_route",db.execute.call_args_list[0].args[0])
        self.assertEqual(db.execute.call_count,2)
        db.reset_mock()
        self.assertEqual(bot.accept(db,2,26,update), (26,None))
        db.execute.assert_not_called()

    @patch("bot.send", return_value=("unknown", None))
    def test_dispatch(self, send):
        db = MagicMock()
        db.execute.return_value.fetchone.side_effect = [("key", "profile", 3, "notice"), None]
        bot.dispatch(db, 2)
        send.assert_called_once_with(3, "notice")
        db.execute.assert_any_call(bot.FINISH, ("unknown", None, "key", "profile"))


if __name__ == "__main__":
    unittest.main()
