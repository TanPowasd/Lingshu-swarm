import type { RosterMember } from '../../protocol.js'
import { ChevronIcon, SearchIcon } from './components.js'
import type { ActivePanel } from './panel-model.js'
import { renderMember } from './MemberRow.js'

export function renderMembers(model: ActivePanel) {
  const {
    memberQuery, setMemberQuery, showRetired, setShowRetired, visibleMembers, coordinatorMembers,
    workingMembers, idleMembers, retiredMembers,
  } = model
  const renderMemberRow = (member: RosterMember) => renderMember(model, member)

  return (
    <div className="sw-roster-wrap">
      <div className="sw-search-box">
        <SearchIcon />
        <input
          type="search"
          value={memberQuery}
          aria-label="搜索成员"
          placeholder="搜索成员名、角色或模型…"
          onChange={(e) => setMemberQuery(e.target.value)}
        />
      </div>

      {visibleMembers.length === 0 && <div className="sw-thread-empty">暂无匹配成员</div>}

      {coordinatorMembers.length > 0 && (
        <div className="sw-roster-group">
          <div className="sw-roster-group-head">蜂王协调者</div>
          <div className="sw-member-grid">{coordinatorMembers.map(renderMemberRow)}</div>
        </div>
      )}

      {workingMembers.length > 0 && (
        <div className="sw-roster-group">
          <div className="sw-roster-group-head">活跃执行 ({workingMembers.length})</div>
          <div className="sw-member-grid">{workingMembers.map(renderMemberRow)}</div>
        </div>
      )}

      {idleMembers.length > 0 && (
        <div className="sw-roster-group">
          <div className="sw-roster-group-head">待命停驻 ({idleMembers.length})</div>
          <div className="sw-member-grid">{idleMembers.map(renderMemberRow)}</div>
        </div>
      )}

      {retiredMembers.length > 0 && (
        <div className="sw-roster-group">
          <button
            type="button"
            className="sw-roster-retired-toggle"
            aria-expanded={showRetired}
            onClick={() => setShowRetired((v) => !v)}
          >
            <ChevronIcon open={showRetired} />
            <span>已终止 ({retiredMembers.length})</span>
          </button>
          <div className="sw-member-grid" hidden={!showRetired}>
            {retiredMembers.map(renderMemberRow)}
          </div>
        </div>
      )}
    </div>
  )
}
