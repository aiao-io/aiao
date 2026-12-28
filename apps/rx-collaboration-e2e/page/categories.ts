import { getEntityMetadata, type AiaoRx, type EntityType } from '@aiao/rx';

interface Category {
  id: string;
  name: string;
}

/** 工作台副本里的「资产分类」：每个库各有一份克隆的实体类，按名字从库的配置里取。 */
function categoryType(database: AiaoRx): EntityType {
  const type = database.config.entities.find(entity => getEntityMetadata(entity).name === 'AssetCategory');
  if (!type) throw new Error('AssetCategory is not registered in the workbench copy');
  return type as EntityType;
}

/**
 * 最小的实体页：列出全部分类，填名称新建一条，点「改名」把输入框里的名称写给那一条。读写的都是工作台副本，和应用的实体页一样
 * 不经过协作包。
 *
 * @param host - 容器元素
 * @param database - 工作台副本
 * @returns 卸载函数
 */
export function mountCategories(host: HTMLElement, database: AiaoRx): () => void {
  const type = categoryType(database);
  const form = document.createElement('form');
  form.className = 'flex items-end gap-2 p-4';
  const label = document.createElement('label');
  label.textContent = '分类名';
  const input = document.createElement('input');
  input.className = 'input input-sm';
  input.required = true;
  label.append(input);
  const add = document.createElement('button');
  add.className = 'btn btn-sm';
  add.textContent = '新增分类';
  form.append(label, add);
  const failure = document.createElement('p');
  failure.dataset['testid'] = 'category-error';
  failure.setAttribute('role', 'alert');
  const list = document.createElement('ul');
  list.dataset['testid'] = 'category-list';
  host.replaceChildren(form, failure, list);

  const write = async (work: () => Promise<unknown>) => {
    failure.textContent = '';
    try {
      await work();
      input.value = '';
    } catch (error) {
      failure.textContent = error instanceof Error ? error.message : String(error);
    }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    const category = new (type as new () => Category)();
    category.name = input.value;
    void write(() => database.entityManager.save(category as never));
  });
  const rename = (category: Category) => {
    category.name = input.value;
    return write(() => database.entityManager.save(category as never));
  };
  const subscription = database.entityManager
    .getRepository(type)
    .find({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'name', sort: 'asc' }], limit: 200 })
    .subscribe(rows => {
      list.replaceChildren(
        ...(rows as unknown as Category[]).map(category => {
          const item = document.createElement('li');
          item.className = 'flex items-center gap-2 px-4 py-1';
          item.dataset['id'] = category.id;
          const name = document.createElement('span');
          name.textContent = category.name;
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn btn-xs';
          button.textContent = '改名';
          button.addEventListener('click', () => void rename(category));
          item.append(name, button);
          return item;
        })
      );
    });
  return () => {
    subscription.unsubscribe();
    host.replaceChildren();
  };
}
