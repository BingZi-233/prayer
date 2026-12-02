import { describe, it, expect, beforeEach } from "vitest"
import {
  NameCache,
  NAME_CACHE_TTL_MS,
  resetNameCache,
  getNameCache,
} from "@/lib/core/chat/name-cache"
import { openDb } from "@/lib/core/db/index"
import { createSqliteNameCachePersistence } from "@/lib/core/chat/name-cache-store"

describe("NameCache", () => {
  let now = 1_000_000
  let cache: NameCache

  beforeEach(() => {
    now = 1_000_000
    cache = resetNameCache(new NameCache(() => now))
  })

  it("群名与用户名分表:同数字 id 互不覆盖", () => {
    cache.setGroupsList([
      { channel: "qq", chatId: "10001", chatName: "客服大群" },
    ])
    cache.setMembersList(999, [{ userId: 10001, name: "小明" }])

    expect(cache.getGroupName(10001)).toBe("客服大群")
    expect(cache.getUserName(10001)).toBe("小明")
  })

  it("getGroupName 对 TG 负 chatId 走 tg 通道", () => {
    cache.setChatName("tg", "-1002816910724", "Packycode Chat")
    expect(cache.getGroupName(-1002816910724)).toBe("Packycode Chat")
    expect(cache.getChatName("tg", "-1002816910724")).toBe("Packycode Chat")
    expect(cache.listCachedChatNames()).toEqual([
      {
        channel: "tg",
        chatId: "-1002816910724",
        chatName: "Packycode Chat",
      },
    ])
  })

  it("setChatName / getChatName / listCachedChatNames 以 channel:chatId 为键", () => {
    cache.setChatName("tg", "-1002816910724", "Packycode Chat")
    cache.setChatName("qq", "10001", "客服大群")
    expect(cache.getChatName("tg", "-1002816910724")).toBe("Packycode Chat")
    expect(cache.getChatName("qq", "10001")).toBe("客服大群")
    // 错通道不命中
    expect(cache.getChatName("qq", "-1002816910724")).toBeUndefined()
    expect(cache.listCachedChatNames()).toEqual(
      expect.arrayContaining([
        {
          channel: "tg",
          chatId: "-1002816910724",
          chatName: "Packycode Chat",
        },
        { channel: "qq", chatId: "10001", chatName: "客服大群" },
      ])
    )
  })

  it("群列表命中后返回拷贝,写回不影响缓存", () => {
    cache.setGroupsList([
      { channel: "qq", chatId: "1", chatName: "甲" },
      { channel: "qq", chatId: "2", chatName: "乙" },
    ])
    const a = cache.getGroupsList()!
    a[0]!.chatName = "被改"
    expect(cache.getGroupsList()![0]!.chatName).toBe("甲")
  })

  it("TTL 内 getGroupsList 命中;过期后 miss", () => {
    cache.setGroupsList([{ channel: "qq", chatId: "1", chatName: "甲" }])
    expect(cache.getGroupsList()?.map((g) => g.chatId)).toEqual(["1"])

    now += NAME_CACHE_TTL_MS - 1
    expect(cache.getGroupsList()).toBeDefined()

    now += 2
    expect(cache.getGroupsList()).toBeUndefined()
    expect(cache.getGroupName(1)).toBeUndefined()
  })

  it("成员列表按群缓存;TTL 过期 miss", () => {
    cache.setMembersList(10, [
      { userId: 1, name: "A" },
      { userId: 2, name: "B" },
    ])
    expect(cache.getMembersList(10)?.map((m) => m.userId)).toEqual([1, 2])
    expect(cache.getMembersList(11)).toBeUndefined()
    expect(cache.getUserName(1)).toBe("A")

    now += NAME_CACHE_TTL_MS + 1
    expect(cache.getMembersList(10)).toBeUndefined()
    expect(cache.getUserName(1)).toBeUndefined()
  })

  it("clear 清空所有分表与快照", () => {
    cache.setGroupsList([{ channel: "qq", chatId: "1", chatName: "甲" }])
    cache.setMembersList(1, [{ userId: 2, name: "乙" }])
    cache.clear()
    expect(cache.getGroupsList()).toBeUndefined()
    expect(cache.getMembersList(1)).toBeUndefined()
    expect(cache.getGroupName(1)).toBeUndefined()
    expect(cache.getUserName(2)).toBeUndefined()
    expect(cache.size()).toEqual({
      groups: 0,
      users: 0,
      memberSnaps: 0,
      hasGroupsSnap: false,
    })
  })

  it("getNameCache 返回进程单例", () => {
    const a = getNameCache()
    const b = getNameCache()
    expect(a).toBe(b)
    expect(a).toBe(cache)
  })
})

describe("NameCache SQLite 持久化", () => {
  it("写入后新实例 attach 可灌回,群/用户分表不串", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)

    let now = 5_000_000
    const a = new NameCache(() => now)
    a.attachPersistence(store)
    a.setGroupsList([{ channel: "qq", chatId: "42", chatName: "群甲" }])
    a.setMembersList(42, [{ userId: 42, name: "用户甲" }])

    // 模拟重启:新内存实例 + 同一 DB
    const b = new NameCache(() => now)
    b.attachPersistence(store)
    expect(b.getGroupsList()?.[0]).toEqual({
      channel: "qq",
      chatId: "42",
      chatName: "群甲",
    })
    expect(b.getGroupName(42)).toBe("群甲")
    expect(b.getUserName(42)).toBe("用户甲")
    expect(b.getMembersList(42)?.[0]?.name).toBe("用户甲")

    // 过期后灌回为空
    now += NAME_CACHE_TTL_MS + 1
    const c = new NameCache(() => now)
    c.attachPersistence(store)
    expect(c.getGroupsList()).toBeUndefined()
    expect(c.getGroupName(42)).toBeUndefined()
    expect(c.getUserName(42)).toBeUndefined()
    expect(c.getMembersList(42)).toBeUndefined()
  })

  it("clear 同步清盘", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)
    const a = new NameCache()
    a.attachPersistence(store)
    a.setGroupsList([{ channel: "qq", chatId: "1", chatName: "甲" }])
    a.clear()

    const b = new NameCache()
    b.attachPersistence(store)
    expect(b.getGroupsList()).toBeUndefined()
  })

  it("setChatName TG 负 chatId 持久化灌回", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)
    const a = new NameCache()
    a.attachPersistence(store)
    a.setChatName("tg", "-1002816910724", "Packycode Chat")

    const b = new NameCache()
    b.attachPersistence(store)
    expect(b.getChatName("tg", "-1002816910724")).toBe("Packycode Chat")
    expect(b.getGroupName(-1002816910724)).toBe("Packycode Chat")
  })

  it("兼容读旧 {groupId,groupName} 群列表快照与负 INTEGER group_id", () => {
    const db = openDb(":memory:", 3)
    const exp = Date.now() + 86_400_000
    db.prepare(
      "INSERT INTO name_cache_groups_list (id, rows_json, exp) VALUES (1, ?, ?)"
    ).run(JSON.stringify([{ groupId: 42, groupName: "群甲" }]), exp)
    db.prepare(
      "INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)"
    ).run(42, "群甲", exp)
    db.prepare(
      "INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)"
    ).run(-1002816910724, "Packycode Chat", exp)

    const store = createSqliteNameCachePersistence(db)
    const cache = new NameCache()
    cache.attachPersistence(store)
    expect(cache.getGroupsList()).toEqual([
      { channel: "qq", chatId: "42", chatName: "群甲" },
    ])
    expect(cache.getChatName("qq", "42")).toBe("群甲")
    expect(cache.getGroupName(42)).toBe("群甲")
    expect(cache.getChatName("tg", "-1002816910724")).toBe("Packycode Chat")
    expect(cache.getGroupName(-1002816910724)).toBe("Packycode Chat")
  })

  it("群列表快照同时写 ChatNameRow 与旧 {groupId,groupName}(可回滚)", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)
    const a = new NameCache()
    a.attachPersistence(store)
    a.setGroupsList([{ channel: "qq", chatId: "7", chatName: "新格式" }])
    const raw = (
      db
        .prepare("SELECT rows_json FROM name_cache_groups_list WHERE id = 1")
        .get() as { rows_json: string }
    ).rows_json
    expect(JSON.parse(raw)).toEqual([
      {
        channel: "qq",
        chatId: "7",
        name: "新格式",
        chatName: "新格式",
        groupId: 7,
        groupName: "新格式",
      },
    ])
  })

  it("损坏 JSON 不当作空列表命中", () => {
    const db = openDb(":memory:", 3)
    db.prepare(
      "INSERT INTO name_cache_groups_list (id, rows_json, exp) VALUES (1, ?, ?)"
    ).run("not-json{{{", Date.now() + 86_400_000)
    db.prepare(
      "INSERT INTO name_cache_members (group_id, rows_json, exp) VALUES (?, ?, ?)"
    ).run(9, '{"bad":true}', Date.now() + 86_400_000)

    const store = createSqliteNameCachePersistence(db)
    const cache = new NameCache()
    cache.attachPersistence(store)
    expect(cache.getGroupsList()).toBeUndefined()
    expect(cache.getMembersList(9)).toBeUndefined()
  })

  it("合法空数组仍算命中", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)
    const a = new NameCache()
    a.attachPersistence(store)
    a.setGroupsList([])
    a.setMembersList(1, [])

    const b = new NameCache()
    b.attachPersistence(store)
    expect(b.getGroupsList()).toEqual([])
    expect(b.getMembersList(1)).toEqual([])
  })

  it("同数字 chatId 的 qq 与 tg 不互相覆盖,且都写入 name_cache_chat", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)
    const a = new NameCache()
    a.attachPersistence(store)
    a.setChatName("qq", "123", "QQ群")
    a.setChatName("tg", "123", "TG群")

    expect(a.getChatName("qq", "123")).toBe("QQ群")
    expect(a.getChatName("tg", "123")).toBe("TG群")

    const rows = db
      .prepare(
        "SELECT channel, chat_id, name FROM name_cache_chat ORDER BY channel"
      )
      .all() as { channel: string; chat_id: string; name: string }[]
    expect(rows).toEqual([
      { channel: "qq", chat_id: "123", name: "QQ群" },
      { channel: "tg", chat_id: "123", name: "TG群" },
    ])

    const b = new NameCache()
    b.attachPersistence(store)
    expect(b.getChatName("qq", "123")).toBe("QQ群")
    expect(b.getChatName("tg", "123")).toBe("TG群")
  })

  it("非数字 chatId 写入 name_cache_chat,不写 INTEGER 表", () => {
    const db = openDb(":memory:", 3)
    const store = createSqliteNameCachePersistence(db)
    const a = new NameCache()
    a.attachPersistence(store)
    a.setChatName("tg", "abc-chat", "字母会话")

    expect(
      db.prepare("SELECT channel, chat_id, name FROM name_cache_chat").get()
    ).toEqual({ channel: "tg", chat_id: "abc-chat", name: "字母会话" })
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM name_cache_group").get()
    ).toEqual({ n: 0 })

    const b = new NameCache()
    b.attachPersistence(store)
    expect(b.getChatName("tg", "abc-chat")).toBe("字母会话")
  })

  it("name_cache_chat 优先于旧 INTEGER 行", () => {
    const db = openDb(":memory:", 3)
    const exp = Date.now() + 86_400_000
    db.prepare(
      "INSERT INTO name_cache_group (group_id, name, exp) VALUES (?, ?, ?)"
    ).run(42, "旧INTEGER", exp)
    db.prepare(
      "INSERT INTO name_cache_chat (channel, chat_id, name, exp) VALUES (?, ?, ?, ?)"
    ).run("qq", "42", "新表", exp)

    const cache = new NameCache()
    cache.attachPersistence(createSqliteNameCachePersistence(db))
    expect(cache.getChatName("qq", "42")).toBe("新表")
  })
})
