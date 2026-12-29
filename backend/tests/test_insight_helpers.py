import unittest
from types import SimpleNamespace

from backend.insight_helpers import summarize_mood_records


class MoodInsightTests(unittest.TestCase):
    def test_empty_records_do_not_invent_emotions_or_scores(self):
        result = summarize_mood_records([])
        self.assertEqual(result["count"], 0)
        self.assertEqual(result["average_score"], 0)
        self.assertEqual(result["top_emotions"], [])
        self.assertEqual(result["most_common_emotion"], "Not enough data")
        self.assertEqual(result["emotional_trends"], [])
        self.assertIn("No saved mood check-ins", result["monthly_summary"])

    def test_populated_records_are_summarized_from_values(self):
        records = [
            SimpleNamespace(emotion="Anxious", score=30),
            SimpleNamespace(emotion="Calm", score=80),
            SimpleNamespace(emotion="Calm", score=70),
        ]
        result = summarize_mood_records(records)
        self.assertEqual(result["count"], 3)
        self.assertEqual(result["average_score"], 60)
        self.assertEqual(result["most_common_emotion"], "Calm")
        self.assertEqual(result["top_emotions"], ["Calm", "Anxious"])
        self.assertIn("3 saved mood check-ins", result["monthly_summary"])
        self.assertNotIn("resilience and growth", result["monthly_summary"])

    def test_missing_emotion_is_not_replaced_with_a_positive_default(self):
        result = summarize_mood_records([SimpleNamespace(emotion=None, score=0)])
        self.assertEqual(result["top_emotions"], ["Not recorded"])
        self.assertEqual(result["average_score"], 0)


if __name__ == "__main__":
    unittest.main()
