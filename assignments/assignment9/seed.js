// 用固定的评论 ID 写入样例，重复运行时更新同一条评论。
const reviews = db.getSiblingDB("bookstore_hw9").getCollection("reviews");
const samples = [
  {
    _id: "hw9-101-01", bookId: 101, reviewer: "小林", rating: 5,
    text: "结尾值得回看。",
    replies: [
      { reviewer: "阿宁", text: "回看才发现第一章就有伏笔。" },
      { reviewer: "小周", text: "我也把最后两章读了两遍。" }
    ]
  },
  {
    _id: "hw9-101-02", bookId: 101, reviewer: "小陈", rating: 4,
    text: "前几章节奏偏慢。",
    replies: [{ reviewer: "阿宁", text: "我从第五章开始读进去了。" }]
  },
  {
    _id: "hw9-101-03", bookId: 101, reviewer: "小吴", rating: 5,
    text: "人物的选择很有说服力。",
    replies: [{ reviewer: "小林", text: "尤其是车站告别那一段。" }]
  },
  {
    _id: "hw9-101-04", bookId: 101, reviewer: "小周", rating: 3,
    text: "两条时间线容易读混。",
    replies: [{ reviewer: "小吴", text: "可以留意每章开头的日期。" }]
  },
  {
    _id: "hw9-101-05", bookId: 101, reviewer: "阿宁", rating: 4,
    text: "适合读书会讨论。",
    replies: [
      { reviewer: "小陈", text: "我们上周刚读完。" },
      { reviewer: "小林", text: "你们怎么理解最后一封信？" }
    ]
  },
  {
    _id: "hw9-102-01", bookId: 102, reviewer: "小赵", rating: 1,
    text: "这本书的排版影响阅读。",
    replies: [{ reviewer: "小陈", text: "电子版也有这个问题。" }]
  }
];

const write = reviews.bulkWrite(samples.map(doc => ({
  replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true }
})));
print("MongoDB " + db.version() + " | " + reviews.getFullName());
printjson({ inserted: write.upsertedCount, matched: write.matchedCount });
printjson({ book101: reviews.countDocuments({ bookId: 101 }),
            book102: reviews.countDocuments({ bookId: 102 }) });
printjson(reviews.findOne({ _id: "hw9-101-01" }));
