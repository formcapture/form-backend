import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from '@testing-library/react';
import {
  describe,
  it,
  expect,
  beforeAll,
  vi,
  afterEach,
} from 'vitest';

import { FormConfiguration } from '../../App';

import ItemView from './ItemView';

const jsonEditorConstructorMock = vi.hoisted(() => vi.fn());

vi.mock('@json-editor/json-editor', () => ({
  JSONEditor: function JSONEditorMock(_element: HTMLElement, options: any) {
    jsonEditorConstructorMock(options);
    return {
      on: vi.fn().mockImplementation((event, callback) => {
        if (event === 'ready') {
          // Fire synchronously so editorReady becomes true
          callback();
        }
      }),
      setValue: vi.fn(),
      getValue: () => ({name: 'Test-Object 1', value: 1}),
    };
  },
}));

describe('<ItemView />', () => {
  const mockData: FormConfiguration = {
    config: {
      properties: {
        name: {type: 'string'},
        value: {type: 'integer'},
      },
      editable: true,
      type: 'object',
      refreshLayersIds: [],
      idColumn: '1',
      views: {
        table: true,
        item: true
      },
      order: 'desc',
      orderBy: 'foo'
    },
    data: {
      count: 1,
      data: [
        {name: 'Test-Object 1', value: 1},
      ]
    },
  };

  const formId = '123';
  const itemId = '1';
  const previousView = '/previous';

  beforeAll(() => {
    Object.defineProperty(globalThis.window, 'location', {
      value: {
        href: '',
        origin: '',
        assign: vi.fn(),
        replace: vi.fn(),
        reload: vi.fn(),
        toString: vi.fn().mockReturnValue(''),
      },
      writable: true
    });

    Object.defineProperty(globalThis.window, 'history', {
      value: {
        pushState: vi.fn(),
        replaceState: vi.fn(),
        go: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
      },
      writable: true
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('is defined', () => {
    expect(ItemView).not.toBeNull();
  });

  it('passes the configured property order to the JSON editor', () => {
    const orderedData: FormConfiguration = {
      ...mockData,
      config: {
        ...mockData.config,
        properties: {
          value: {type: 'integer'},
          name: {type: 'string'}
        }
      }
    };

    render(
      <ItemView
        data={orderedData}
        formId={formId}
        itemId={itemId}
        previousView={previousView}
      />
    );

    const editorOptions = jsonEditorConstructorMock.mock.lastCall?.[0];
    expect(Object.keys(editorOptions.schema.properties)).toEqual(['value', 'name']);
  });

  it('renders the editor and handles back button', async () => {
    render(
      <ItemView
        data={mockData}
        formId={formId}
        itemId={itemId}
        previousView={previousView}
      />
    );

    const backButton = screen.getByText('< ItemView.backTxt');
    expect(backButton).not.toBeNull();

    fireEvent.click(backButton);
    await waitFor(() => {
      expect(window.location.href).toBe(window.location.origin + previousView);
    });
  });

  it('handles the save action', async () => {
    render(
      <ItemView
        data={mockData}
        formId={formId}
        itemId={itemId}
        previousView={previousView}
      />
    );

    function createFetchResponse(data: any) {
      return {
        success: true,
        status: 200,
        json: () => new Promise((resolve) => resolve(data)),
      };
    }

    globalThis.fetch = vi.fn().mockResolvedValue(createFetchResponse({success: true}));

    const saveButton = await screen.findByText('ItemView.saveTxt');
    expect(saveButton).not.toBeNull();
    fireEvent.click(saveButton);
    await Promise.resolve();

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(`../form/${formId}/item/${itemId}`, expect.objectContaining({
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({name: 'Test-Object 1', value: 1})
      }));
    });
  });
});
