# TODO

## Duets missing singer parts
| Song | Artists | lrclib_id | Note |
|---|---|---|---|
| 手心的薔薇 | 林俊傑 JJ Lin, 鄧紫棋 G.E.M. | 9031682 | No labelled original on NetEase/QQ (only a live cover by other singers); KKBOX needs a JS-capable browser; mojim.com unreachable from cloud. |

## Chords to verify (single source or blocked by UG rate limiting, 2026-12-13)
Retry slowly from one agent (see CLAUDE.md "Data quality"):
- Not compared (UG 429): 手心的薔薇, 青花瓷, 退後, 楓, 天黑黑, 永不失聯的愛, 龍捲風, 小幸運, 怎麼了, 彩虹, 終於了解自由,
  下雨天, 黑色幽默, 回到過去, 花海, 夜曲, 簡單愛, 摯友, 愛情教會我們的事, 我愛他, 凉凉, 我会等, 流星雨, 我好想你, 紅豆.
- Single source on UG: 珊瑚海, 以後別做朋友, Special Person, 紅塵客棧, 離開你以後, 屋頂, 藉口, 心雨, 最後一堂課, 失落沙洲,
  都幾歲了, 說好的幸福呢, 不該 (coverage 0.6), 明明就, Love Song, 三人遊, 菊花台, 如果雨之後, 如果能幸福, 追光者, 體面, 字字句句,
  浪漫手機, 斷了的弦, 致你, 愛你但說不出口 (all four have only one UG Chords tab, 2026-12-19).
- 雨愛: second tab 1134774 agrees only 0.59 (reharmonised C-shape version; its "Capo 3" contradicts its own "Key: E"); kept 1009977 (E, no capo).
- Disputed (kept ours): 千里之外 (other tab is a jazz reharmonisation), 洋蔥 (verse differs from 楊宗緯/Mayday tabs), 默.

## Songs without chords (no free UG Chords tab found)
小酒窩 (UG 1752589 / 1818018 exist for JJ's solo version — our lyrics are the duet; try once UG unblocks),
算什麼男人, 我不配, 無所謂, 世界末日, 暗號, 为一人, 短暫的愛過我, 我是一只鱼, 烂片剧情, 天真有邪, 手寫的從前, 說了再見,
一點點, 妳聽得到, 東風破, 上海一九四三, 爱上你, Superb, 我想我会, 黏黏, 自由, 聽媽媽的話, 分裂, 白色風車, 黑色毛衣, 園遊會,
半島鐵盒, 我落淚．情緒零碎, Only Have Feelings For You.
