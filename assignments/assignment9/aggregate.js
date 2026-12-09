const reviews = db.getSiblingDB("bookstore_hw9").getCollection("reviews");
const pipeline = [
  { $match: { bookId: 101 } },
  { $facet: {
    scores: [
      { $group: {
        _id: "$bookId",
        reviewCount: { $sum: 1 },
        averageRating: { $avg: "$rating" }
      } }
    ],
    replies: [{ $unwind: "$replies" }, { $count: "total" }]
  } },
  { $unwind: "$scores" },
  { $project: {
    _id: 0, bookId: "$scores._id", reviewCount: "$scores.reviewCount",
    averageRating: "$scores.averageRating",
    totalReplies: { $ifNull: [{ $first: "$replies.total" }, 0] }
  } }
];
reviews.aggregate(pipeline).forEach(doc => printjson(doc));
