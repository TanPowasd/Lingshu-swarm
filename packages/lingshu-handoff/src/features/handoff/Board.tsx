import { getBeeTileStyle, PixelBee } from '../../ui/HiveDagView.js'
import {
  MSG_COLLAPSE_THRESHOLD, AUTHOR_ROLE_LABEL, TAG_LABEL, tagPillClass, rolePillClass,
  mapMemberToBeeState, formatTime, shortenPath,
} from './format.js'
import { SearchIcon } from './components.js'
import { renderRichMessage } from './messages.js'
import type { ActivePanel } from './panel-model.js'

export function renderBoard(model: ActivePanel) {
  const {
    setMainTab, olderPosts, hasMoreOlder, filterTab, setFilterTab, memberFilter, setMemberFilter,
    boardQuery, setBoardQuery, expandedMsgs, setExpandedMsgs, highlightSeq, setDraft, busyKey,
    activeChannel, setActiveChannel, draftRef, msgRefs, state, memberByName, mergedBoard,
    availableChannels, hasNonMainChannels, filteredBoard, handleFilterKeyDown, handleLoadOlder,
    handleJumpSeq, milestoneCount,
  } = model

  return (
    <>
      <div className="sw-board-toolbar">
        <div className="sw-search-box">
          <SearchIcon />
          <input
            type="search"
            value={boardQuery}
            aria-label="搜索公共板消息"
            placeholder="搜索消息、@成员 或 #seq…"
            onChange={(e) => setBoardQuery(e.target.value)}
          />
        </div>
        <div
          className="sw-tablist"
          role="tablist"
          aria-label="公共板筛选模式"
          onKeyDown={handleFilterKeyDown}
        >
          <button
            type="button"
            role="tab"
            className="sw-tab"
            aria-selected={filterTab === 'all'}
            tabIndex={filterTab === 'all' ? 0 : -1}
            onClick={() => setFilterTab('all')}
          >
            全部 ({mergedBoard.length})
          </button>
          <button
            type="button"
            role="tab"
            className="sw-tab"
            aria-selected={filterTab === 'milestones'}
            tabIndex={filterTab === 'milestones' ? 0 : -1}
            onClick={() => setFilterTab('milestones')}
          >
            关键里程碑 ({milestoneCount})
          </button>
          <button
            type="button"
            role="tab"
            className="sw-tab"
            aria-selected={filterTab === 'member'}
            tabIndex={filterTab === 'member' ? 0 : -1}
            onClick={() => {
              setFilterTab('member')
              if (!memberFilter && state.members.length > 0) {
                setMemberFilter(state.members[0].name)
              }
            }}
          >
            仅看某成员
          </button>
        </div>
      </div>

      {hasNonMainChannels && (
        <div className="sw-channels" role="group" aria-label="消息频道">
          <button
            type="button"
            className={`sw-channel-tab${activeChannel === '' ? ' sw-channel-tab-active' : ''}`}
            aria-pressed={activeChannel === ''}
            onClick={() => setActiveChannel('')}
          >
            全部频道
          </button>
          {availableChannels.map((ch) => (
            <button
              key={ch}
              type="button"
              className={`sw-channel-tab${activeChannel === ch ? ' sw-channel-tab-active' : ''}`}
              aria-pressed={activeChannel === ch}
              onClick={() => setActiveChannel(ch)}
            >
              #{ch}
            </button>
          ))}
        </div>
      )}

      {filterTab === 'member' && state.members.length > 0 && (
        <div className="sw-filter-bar" role="group" aria-label="选择成员">
          {state.members.map((m) => (
            <button
              key={m.name}
              type="button"
              className="sw-filter-chip"
              aria-pressed={memberFilter === m.name}
              onClick={() => setMemberFilter(m.name)}
            >
              @{m.name}
            </button>
          ))}
        </div>
      )}

      {(olderPosts.length > 0 ? hasMoreOlder : state.truncatedBeforeSeq > 0) && (
        <button
          type="button"
          className="sw-load-more"
          disabled={busyKey !== null}
          onClick={handleLoadOlder}
        >
          {busyKey === 'load-older' ? '正在加载…' : '加载更早消息'}
        </button>
      )}

      <div className="sw-board-list">
        {filteredBoard.length === 0 && <div className="sw-thread-empty">暂无匹配消息</div>}
        {filteredBoard.map((msg) => {
          const isHumanOrSystem = msg.authorRole === 'human' || msg.authorRole === 'system'
          const isQueenMsg = msg.authorRole === 'coordinator'
          const authorMember = memberByName.get(msg.author.toLowerCase())
          const authorBeeState = mapMemberToBeeState(authorMember, false)
          const isLong = msg.text.length > MSG_COLLAPSE_THRESHOLD
          const isExpanded = expandedMsgs.has(msg.seq)
          const shownText = isLong && !isExpanded ? `${msg.text.slice(0, MSG_COLLAPSE_THRESHOLD)}…` : msg.text
          return (
            <article
              key={`${msg.handoffId}-${msg.seq}`}
              ref={(el) => {
                if (el) msgRefs.current.set(msg.seq, el)
                else msgRefs.current.delete(msg.seq)
              }}
              className={`sw-msg-row${highlightSeq === msg.seq ? ' sw-msg-highlight' : ''}`}
            >
              {isHumanOrSystem ? (
                <div
                  className={`sw-bee-tile sw-bee-tile-sm ${msg.authorRole === 'human' ? 'sw-avatar-human' : 'sw-avatar-system'}`}
                  aria-hidden="true"
                >
                  {msg.authorRole === 'human' ? '我' : '系'}
                </div>
              ) : (
                <div
                  className={`sw-bee-tile sw-bee-tile-sm${isQueenMsg ? ' sw-bee-tile-queen' : ''}`}
                  style={getBeeTileStyle(msg.author, isQueenMsg)}
                  aria-hidden="true"
                >
                  <PixelBee name={msg.author} isQueen={isQueenMsg} state={authorBeeState} scale={1} />
                </div>
              )}
              <div className="sw-msg-body">
                <div className="sw-msg-head">
                  <span className="sw-msg-author">{msg.author}</span>
                  <span className={rolePillClass(msg.authorRole)}>{AUTHOR_ROLE_LABEL[msg.authorRole]}</span>
                  {msg.mentions.length > 0 && (
                    <span className="sw-msg-to">
                      → {msg.mentions.slice(0, 3).map((m) => `@${m}`).join(' ')}
                      {msg.mentions.length > 3 ? ` +${msg.mentions.length - 3}` : ''}
                    </span>
                  )}
                  {msg.tag !== 'note' && (
                    <span className={tagPillClass(msg.tag)}>{TAG_LABEL[msg.tag]}</span>
                  )}
                  {msg.channel && msg.channel !== 'main' && (
                    <span className="sw-msg-channel">#{msg.channel}</span>
                  )}
                  <span className="sw-msg-meta-right">
                    <button
                      type="button"
                      className="sw-seq-btn"
                      title={`引用消息 #${msg.seq}`}
                      onClick={() => {
                        setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}#${msg.seq} `)
                        draftRef.current?.focus()
                      }}
                    >
                      #{msg.seq}
                    </button>
                    <span className="sw-msg-time">{formatTime(msg.ts)}</span>
                  </span>
                </div>
                <p className="sw-msg-text">{renderRichMessage(shownText, handleJumpSeq)}</p>
                {isLong && (
                  <button
                    type="button"
                    className="sw-link-btn sw-msg-expand"
                    onClick={() => {
                      setExpandedMsgs((prev) => {
                        const next = new Set(prev)
                        if (next.has(msg.seq)) next.delete(msg.seq)
                        else next.add(msg.seq)
                        return next
                      })
                    }}
                  >
                    {isExpanded ? '收起' : '展开全文'}
                  </button>
                )}
                {msg.screenshots.length > 0 && (
                  <div className="sw-shot-links">
                    {msg.screenshots.map((shot) => (
                      <button
                        key={shot}
                        type="button"
                        className="sw-shot-link-btn"
                        title={`在总览画廊中查看截图：${shot}`}
                        onClick={() => setMainTab('overview')}
                      >
                        截图：{shortenPath(shot)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </>
  )
}
