# 考研英语词频

1998–2026 年考研英语（英语一、英语二）真题词频。可以按年份、卷种、题型和词性筛选，点开一个词能看到它出现在哪一年的哪道题里。

页面：仓库打开后，GitHub Pages 的地址末尾加上 `/web/`，或者直接打开仓库首页，会跳进词频页。

本地查看：

```bash
node server.js
```

然后打开 http://127.0.0.1:8765/web/ 。不要直接双击 html，浏览器会拦掉本地文件的数据请求。

## 数据从哪来

题目文本整理自 [structured-kaoyan-english](https://github.com/LIziak112/structured-kaoyan-english)。按该仓库的分层许可，试题正文可以自由使用；题目 JSON 里如果带有解析，解析只用于个人学习，不能商用，使用时请注明出处。

单词释义来自 [ECDICT](https://github.com/skywind3000/ECDICT)（MIT）。人名、机构名和文章里的生造词有一部分是按原文补的。

词典原件和上游题库没有放进这个仓库。`sources/ecdict/` 里的 StarDict 文件超过 GitHub 的单文件限制，需要重新生成词表时再自行下载。
